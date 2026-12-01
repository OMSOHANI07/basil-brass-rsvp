/**
 * mailGuard.send — THE ONLY function that may call MailTransport.send (spec 0.1, OUT-01..OUT-06).
 * Enforces: subject prefix (OUT-01, X-53), recipient allowlist (OUT-02, X-51), one recipient,
 * suppression at send time (OUT-04, X-52), idempotency keys written in the same transaction
 * that marks the email sent (OUT-06), retry/backoff (X-40), bounces (X-41), host failures (X-49),
 * Gmail send caps, and guest/host type separation (E-A16).
 */
import { createHash } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { Ctx } from "../context";
import { addMinutes } from "../clock";
import { audit, events, guests, outbound } from "../store/schema";
import type { Db, EventRow, GuestRow } from "../store/types";
import { GUEST_EMAIL_TYPES, type EmailType } from "../types";
import { addNotice } from "../report/notices";
import { PermanentSendError, TransientSendError } from "./transport";
import { runShort } from "./token";

export class ForbiddenRecipientError extends Error {
  constructor(readonly to: string) {
    super("ForbiddenRecipientError: recipient is not on this event's allowlist");
    this.name = "ForbiddenRecipientError";
  }
}

export type GuardScope =
  | { kind: "event"; run: EventRow }
  /** Validation failure (IN-13): the only allowed recipient is the host; there is no valid roster. */
  | { kind: "rejection"; uploadId: string; eventId: string | null; hostEmail: string };

export type SendRequest = {
  to: string;
  recipient: { kind: "guest"; guestId: string } | { kind: "host" };
  type: EmailType;
  seq: number;
  subject: string;
  text: string;
  html?: string;
  /** Re-checked inside the transaction (REM-06: reply beats reminder). */
  precheck?: (tx: Db, guest: GuestRow | null) => boolean | Promise<boolean>;
  /** State updates committed atomically with the "sent" mark. */
  onSent?: (tx: Db, sentAt: Date, messageId: string) => Promise<void>;
};

export type SendOutcome =
  "sent" | "duplicate" | "suppressed" | "skipped" | "deferred" | "retry" | "failed" | "capped";

export function idempotencyKey(
  scope: GuardScope,
  who: string,
  type: EmailType,
  seq: number,
): string {
  return scope.kind === "event"
    ? `${scope.run.runId}:${who}:${type}:${seq}`
    : `upload:${scope.uploadId}:${who}:${type}:${seq}`;
}

function scopeEventId(scope: GuardScope): string {
  if (scope.kind === "event") return scope.run.eventId;
  return scope.eventId && !/[\[\]]/.test(scope.eventId) ? scope.eventId : "NO-EVENT-ID";
}

function istDayStart(now: Date): Date {
  const IST = 330 * 60_000;
  const local = new Date(now.getTime() + IST);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - IST);
}

export async function send(ctx: Ctx, scope: GuardScope, req: SendRequest): Promise<SendOutcome> {
  const eventId = scopeEventId(scope);
  const runId = scope.kind === "event" ? scope.run.runId : null;
  const who = req.recipient.kind === "guest" ? req.recipient.guestId : "HOST";
  const to = req.to.trim().toLowerCase();

  // E-A16: guest email types only to guests; report/escalation/notices/rejections only to the host.
  const guestType = GUEST_EMAIL_TYPES.includes(req.type);
  if (guestType !== (req.recipient.kind === "guest")) {
    await forbid(ctx, scope, who, to, "type/recipient mismatch");
  }

  // OUT-02 allowlist, resolved from the database (never from message content).
  if (req.recipient.kind === "host") {
    const host = scope.kind === "event" ? scope.run.hostEmail : scope.hostEmail;
    if (to !== host.trim().toLowerCase() || /[,;\s]/.test(req.to.trim()))
      await forbid(ctx, scope, who, to, "not host");
  } else {
    if (scope.kind !== "event") await forbid(ctx, scope, who, to, "no roster");
  }

  // OUT-01 / X-53: the guard adds the prefix itself if a caller forgot it.
  const prefix = `[${eventId}] `;
  let subject = req.subject;
  if (!subject.startsWith(prefix)) {
    ctx.log.warn("guard.prefix_added", { runId, type: req.type });
    subject = prefix + subject;
  }

  const key = idempotencyKey(scope, who, req.type, req.seq);
  const now = ctx.clock.now();
  const messageId = `<${createHash("sha1").update(key).digest("hex").slice(0, 24)}.${scope.kind === "event" ? runShort(scope.run.runId) : "upload"}@${ctx.transport.messageIdDomain()}>`;

  const result = await ctx.db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(outbound)
      .where(eq(outbound.idempotencyKey, key))
      .limit(1);
    if (existing?.status === "SENT") return { outcome: "duplicate" as const };
    if (existing?.status === "FAILED") return { outcome: "failed" as const };
    if (existing?.status === "RETRY" && existing.nextAttemptAt && existing.nextAttemptAt > now) {
      return { outcome: "deferred" as const };
    }

    let guest: GuestRow | null = null;
    let replyTo: string | undefined;
    let inReplyTo: string | undefined;
    if (req.recipient.kind === "guest" && scope.kind === "event") {
      const gid = req.recipient.guestId;
      [guest] = await tx
        .select()
        .from(guests)
        .where(and(eq(guests.runId, scope.run.runId), eq(guests.guestId, gid)))
        .for("update")
        .limit(1);
      if (!guest || guest.emailNorm !== to) return { outcome: "forbidden" as const };
      // OUT-04 / X-52: suppression checked at send time, inside the transaction.
      if (guest.suppressed || guest.bounced) {
        await tx.insert(audit).values({
          runId: scope.run.runId,
          guestId: gid,
          fromState: guest.state,
          toState: guest.state,
          reason: `SUPPRESSED_DROP ${req.type}`,
          at: now,
        });
        return { outcome: "suppressed" as const };
      }
      replyTo = ctx.transport.replyAddress(guest.replyToken);
      inReplyTo = req.type === "INVITE" ? undefined : (guest.inviteMessageId ?? undefined);
    }
    if (req.precheck && !(await req.precheck(tx as unknown as Db, guest)))
      return { outcome: "skipped" as const };

    // Operational safeguard (public, no-login app): Gmail send caps pause guest sending, never drop it.
    if (ctx.transport.mode === "gmail" && scope.kind === "event" && guest) {
      const reason = await capReason(ctx, tx as unknown as Db, guest, now);
      if (reason) {
        await tx
          .update(events)
          .set({ pausedReason: reason })
          .where(eq(events.runId, scope.run.runId));
        await addNotice(
          tx as unknown as Db,
          scope.run.runId,
          "sending paused",
          `Sending to guests is paused: ${reason}. Nothing has been dropped; emails resume automatically when allowed.`,
          now,
          `cap:${reason.slice(0, 20)}`,
        );
        return { outcome: "capped" as const };
      }
    }

    if (!existing) {
      await tx.insert(outbound).values({
        idempotencyKey: key,
        runId,
        uploadId: scope.kind === "rejection" ? scope.uploadId : scope.run.uploadId,
        eventId,
        guestId: who,
        type: req.type,
        seq: req.seq,
        toAddr: to,
        replyTo: replyTo ?? null,
        subject,
        body: req.text,
        html: req.html ?? null,
        messageId,
        inReplyTo: inReplyTo ?? null,
        status: "PENDING",
        createdAt: now,
      });
    }
    const attempts = (existing?.attempts ?? 0) + 1;
    try {
      await ctx.transport.send(
        {
          to,
          subject,
          text: req.text,
          html: req.html,
          replyTo,
          messageId,
          inReplyTo,
          references: inReplyTo ? [inReplyTo] : undefined,
        },
        tx as unknown as Db,
      );
    } catch (e) {
      if (e instanceof PermanentSendError) {
        await tx
          .update(outbound)
          .set({ status: "FAILED", attempts, error: "permanent" })
          .where(eq(outbound.idempotencyKey, key));
        return { outcome: "failed" as const, permanent: true, guest };
      }
      const backoff = ctx.config.SEND_RETRY_BACKOFF_MIN;
      const wait = backoff[Math.min(attempts - 1, backoff.length - 1)];
      await tx
        .update(outbound)
        .set({
          status: "RETRY",
          attempts,
          nextAttemptAt: addMinutes(now, wait),
          error: e instanceof TransientSendError ? "transient" : "error",
        })
        .where(eq(outbound.idempotencyKey, key));
      return { outcome: "retry" as const, attempts };
    }
    await tx
      .update(outbound)
      .set({ status: "SENT", attempts, sentAt: now, error: null })
      .where(eq(outbound.idempotencyKey, key));
    if (req.onSent) await req.onSent(tx as unknown as Db, now, messageId);
    return { outcome: "sent" as const };
  });

  if (result.outcome === "forbidden") await forbid(ctx, scope, who, to, "not on roster");
  if (result.outcome === "sent")
    ctx.log.info("mail.sent", { runId, who, type: req.type, seq: req.seq });
  if (result.outcome === "failed" && "permanent" in result && result.permanent) {
    await handlePermanentFailure(ctx, scope, who, req.type, now);
  }
  if (result.outcome === "retry" && "attempts" in result && scope.kind === "event") {
    ctx.log.warn("mail.retry", { runId, who, type: req.type, attempts: result.attempts });
    if (result.attempts >= ctx.config.SEND_RETRY_BACKOFF_MIN.length) {
      if (who === "HOST") {
        await ctx.db
          .update(events)
          .set({ operatorAlert: `Host email delivery is failing (${req.type}); retrying.` })
          .where(eq(events.runId, scope.run.runId));
      } else {
        await addNotice(
          ctx.db,
          scope.run.runId,
          "send failures",
          `Email to guest ${who} (${req.type}) is still failing after ${result.attempts} attempts; we keep retrying until close.`,
          now,
          `sendfail:${who}:${req.type}:${req.seq}`,
        );
      }
    }
  }
  return result.outcome === "forbidden" ? "failed" : (result.outcome as SendOutcome);
}

async function forbid(
  ctx: Ctx,
  scope: GuardScope,
  who: string,
  to: string,
  why: string,
): Promise<never> {
  ctx.log.error("guard.forbidden_recipient", {
    runId: scope.kind === "event" ? scope.run.runId : null,
    who,
    why,
  });
  if (scope.kind === "event") {
    await ctx.db.insert(audit).values({
      runId: scope.run.runId,
      guestId: who === "HOST" ? null : who,
      reason: `FORBIDDEN_RECIPIENT ${why}`,
      at: ctx.clock.now(),
    });
    await ctx.db
      .update(events)
      .set({
        operatorAlert:
          "Blocked an attempt to email an address outside this event (ForbiddenRecipientError).",
      })
      .where(eq(events.runId, scope.run.runId));
  }
  throw new ForbiddenRecipientError(to);
}

async function handlePermanentFailure(
  ctx: Ctx,
  scope: GuardScope,
  who: string,
  type: EmailType,
  now: Date,
) {
  if (scope.kind !== "event") return;
  if (who === "HOST") {
    // X-49: never redirect to anyone else; alert the operator.
    ctx.log.error("CRITICAL host_bounce", { runId: scope.run.runId, type });
    await ctx.db
      .update(events)
      .set({ operatorAlert: `CRITICAL: the host email bounced (${type}).` })
      .where(eq(events.runId, scope.run.runId));
    return;
  }
  // X-41 / D-17: bounced guest — no further sends; final NO_REPLY; host notice.
  await ctx.db
    .update(guests)
    .set({ bounced: true })
    .where(and(eq(guests.runId, scope.run.runId), eq(guests.guestId, who)));
  await ctx.db.insert(audit).values({
    runId: scope.run.runId,
    guestId: who,
    reason: `BOUNCED (${type} permanent failure)`,
    at: now,
  });
  const [g] = await ctx.db
    .select()
    .from(guests)
    .where(and(eq(guests.runId, scope.run.runId), eq(guests.guestId, who)));
  await addNotice(
    ctx.db,
    scope.run.runId,
    "guest email bounced",
    `The email address for ${who} ${g?.name ?? ""}${g?.vip ? " (VIP)" : ""} bounced, so we cannot reach them. They will be reported as NO_REPLY.`,
    now,
    `bounce:${who}`,
  );
}

async function capReason(ctx: Ctx, tx: Db, guest: GuestRow, now: Date): Promise<string | null> {
  if (guest.rosterIndex >= ctx.config.MAX_GUESTS_PER_EVENT) {
    return `this event has more than MAX_GUESTS_PER_EVENT (${ctx.config.MAX_GUESTS_PER_EVENT}) guests`;
  }
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(outbound)
    .where(
      and(
        eq(outbound.status, "SENT"),
        gte(outbound.sentAt, istDayStart(now)),
        inArray(outbound.type, GUEST_EMAIL_TYPES),
      ),
    );
  if (n >= ctx.config.MAX_EMAILS_PER_DAY)
    return `the daily email cap MAX_EMAILS_PER_DAY (${ctx.config.MAX_EMAILS_PER_DAY}) was reached`;
  return null;
}
