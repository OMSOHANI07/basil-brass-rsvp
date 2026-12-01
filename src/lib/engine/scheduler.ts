/**
 * Scheduler tick (TIME-02): per active event, in this order:
 *   (1) fetch + process inbound, (2) send clarifications, (3) send reminders, (4) run close if due.
 * One worker per event at a time (TIME-07): pg_try_advisory_xact_lock(hashtext(run_id)) guards a short lease.
 * Idempotency keys make re-runs and restarts safe (OUT-06, TIME-06, X-70..X-75).
 */
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { OffsetClock, addMinutes } from "../clock";
import type { Ctx } from "../context";
import { LlmUnavailableError } from "../interpret/classifier";
import {
  cleanReplyText,
  isAutoReply,
  isBounce,
  bouncedRecipient,
  matchInbound,
  addressOf,
} from "../mail/inbound";
import { send } from "../mail/guard";
import {
  ackEmail,
  clarifyEmail,
  inviteEmail,
  reminderEmail,
  CLARIFY_ATTENDANCE,
  CLARIFY_PARTY,
} from "../mail/templates";
import type { IncomingMail } from "../mail/transport";
import { addNotice, flushNotices } from "../report/notices";
import { classifications, events, guests, inbound, ticks } from "../store/schema";
import type { EventRow, GuestRow, InboundRow } from "../store/types";
import { applyReply, updateGuest } from "./state";
import { runClose } from "./close";

export type TickStats = {
  fetched: number;
  events: number;
  processed: number;
  sent: number;
  closed: number;
  errors: string[];
};

/** Event-local context: simulation events may run on a fast-forwarded clock. */
export function eventCtx(ctx: Ctx, run: EventRow): Ctx {
  if (!run.clockOffsetMs) return ctx;
  return { ...ctx, clock: new OffsetClock(ctx.clock, run.clockOffsetMs) };
}

function ev(run: EventRow) {
  return { eventId: run.eventId, eventName: run.eventName, closeAt: run.closeAt! };
}

// ---------------------------------------------------------------- invites (INV-01, INV-06)
export async function sendInvites(ctx: Ctx, run0: EventRow): Promise<number> {
  let run = run0;
  if (!run.t0 || !run.closeAt) {
    const t0 = ctx.clock.now();
    const closeAt = addMinutes(t0, run.windowMin); // INV-05: fixed at T0, never moves
    await ctx.db
      .update(events)
      .set({ t0, closeAt })
      .where(and(eq(events.runId, run.runId), isNull(events.t0)));
    [run] = await ctx.db.select().from(events).where(eq(events.runId, run.runId));
  }
  const pending = await ctx.db
    .select()
    .from(guests)
    .where(and(eq(guests.runId, run.runId), eq(guests.state, "PENDING")))
    .orderBy(asc(guests.rosterIndex));
  let sent = 0;
  for (const g of pending.slice(0, ctx.config.SEND_BATCH)) {
    if (ctx.clock.now() >= run.closeAt!) break;
    const r = inviteEmail(ev(run), g.name);
    const out = await send(
      ctx,
      { kind: "event", run },
      {
        to: g.emailNorm,
        recipient: { kind: "guest", guestId: g.guestId },
        type: "INVITE",
        seq: 1,
        ...r,
        precheck: (_tx, fresh) => fresh?.state === "PENDING",
        onSent: async (tx, at, messageId) => {
          await updateGuest(
            tx,
            g,
            { state: "INVITED", inviteSentAt: at, lastEmailAt: at, inviteMessageId: messageId },
            "INVITE sent",
            at,
          );
        },
      },
    );
    if (out === "sent") sent++;
  }
  return sent;
}

// ---------------------------------------------------------------- inbound (spec 3.2 [3a])
/** Global step: pull new mail from the transport and store it, classified by kind and matched to a guest. */
export async function fetchAndStoreInbound(ctx: Ctx): Promise<number> {
  let mails: IncomingMail[];
  try {
    mails = await ctx.transport.fetchInbound(ctx.db);
  } catch {
    ctx.log.warn("inbound.fetch_failed");
    return 0;
  }
  let stored = 0;
  for (const m of mails) {
    const [dup] = await ctx.db
      .select({ id: inbound.id })
      .from(inbound)
      .where(eq(inbound.messageId, m.messageId))
      .limit(1);
    if (dup) continue; // X-48
    const match = await matchInbound(ctx.db, m);
    let kind: InboundRow["kind"] = "REPLY";
    let runId: string | null = null;
    let guestId: string | null = null;
    let note: string | null = null;
    if (isBounce(m)) {
      kind = "BOUNCE";
      const rcpt = bouncedRecipient(m.text);
      if (match.kind === "guest") {
        runId = match.runId;
        guestId = match.guestId;
      } else if (rcpt) {
        const [g] = await ctx.db
          .select()
          .from(guests)
          .innerJoin(events, eq(events.runId, guests.runId))
          .where(and(eq(guests.emailNorm, rcpt), eq(events.status, "ACTIVE")))
          .limit(1);
        if (g) {
          runId = g.guests.runId;
          guestId = g.guests.guestId;
        }
      }
    } else if (match.kind === "none") {
      kind = "UNMATCHED";
      runId = await guessEventForUnmatched(ctx, m.subject);
    } else if (match.kind === "event") {
      kind = "UNMATCHED";
      runId = match.runId;
    } else if (match.kind === "host") {
      kind = "HOST"; // HOST-04 / X-46: never an RSVP (F-12 off)
      runId = match.runId;
    } else {
      runId = match.runId;
      guestId = match.guestId;
      if (isAutoReply(m.headers, m.subject)) kind = "AUTO";
    }
    // X-73: log clock skew between the mail server time and ours.
    const skew = Math.abs(ctx.clock.now().getTime() - m.receivedAt.getTime()) / 1000;
    if (skew > 3600 * 24) note = "clock skew";
    const [row] = await ctx.db
      .insert(inbound)
      .values({
        messageId: m.messageId,
        runId,
        guestId,
        fromAddr: addressOf(m.from),
        toAddr: m.to.join(", "),
        receivedAt: m.receivedAt,
        subject: m.subject,
        raw: m.text,
        headers: { ...m.headers, ...(m.calendar ? { "x-calendar": m.calendar } : {}) },
        cleanText: cleanReplyText(m.text),
        kind,
        matchedBy: match.kind === "guest" ? match.by : match.kind,
        note,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) continue;
    stored++;
    // REM-06: the moment a real reply is stored, the guest has replied (reply beats reminder).
    if (kind === "REPLY" && runId && guestId) {
      const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
      if (run?.closeAt && m.receivedAt < run.closeAt && run.status === "ACTIVE") {
        await ctx.db
          .update(guests)
          .set({ firstReplyAt: m.receivedAt })
          .where(
            and(eq(guests.runId, runId), eq(guests.guestId, guestId), isNull(guests.firstReplyAt)),
          );
      }
    }
  }
  return stored;
}

/**
 * X-31: a sender we cannot match to a guest still belongs to an event when the subject carries its
 * "[EVENT-ID]" prefix, or when exactly one event is running; that event's host gets the notice.
 * The message is never applied to any guest.
 */
async function guessEventForUnmatched(ctx: Ctx, subject: string): Promise<string | null> {
  const active = await ctx.db
    .select({ runId: events.runId, eventId: events.eventId, mailMode: events.mailMode })
    .from(events)
    .where(eq(events.status, "ACTIVE"));
  const mine = active.filter((e) => handlesEvent(ctx, e.mailMode));
  const bySubject = mine.filter((e) => subject.includes(`[${e.eventId}]`));
  if (bySubject.length === 1) return bySubject[0].runId;
  return mine.length === 1 ? mine[0].runId : null;
}

/** Safety lock: a gmail-mode worker never touches simulation events, and vice versa. */
export function handlesEvent(ctx: Ctx, mailMode: string): boolean {
  return mailMode === "gmail" ? ctx.transport.mode === "gmail" : ctx.transport.mode !== "gmail";
}

/** Per-event step (1): apply stored inbound for this event in received-time order (TIME-03, X-33). */
export async function processInbound(ctx: Ctx, run: EventRow): Promise<number> {
  const rows = await ctx.db
    .select()
    .from(inbound)
    .where(and(eq(inbound.runId, run.runId), isNull(inbound.processedAt)))
    .orderBy(asc(inbound.receivedAt), asc(inbound.id))
    .limit(ctx.config.INBOUND_BATCH);
  const now = ctx.clock.now();
  const blocked = new Set<string>();
  let processed = 0;
  for (const msg of rows) {
    const done = (patch: Partial<InboundRow> = {}) =>
      ctx.db
        .update(inbound)
        .set({ processedAt: now, ...patch })
        .where(eq(inbound.id, msg.id));
    const closed = !!run.finalizedAt || (run.closeAt !== null && msg.receivedAt >= run.closeAt);
    const [g] = msg.guestId
      ? await ctx.db
          .select()
          .from(guests)
          .where(and(eq(guests.runId, run.runId), eq(guests.guestId, msg.guestId)))
      : [];
    const who = g ? `${g.guestId} ${g.name}${g.vip ? " (VIP)" : ""}` : "";

    if (msg.kind === "UNMATCHED") {
      await addNotice(
        ctx.db,
        run.runId,
        "unmatched message",
        `We received a message from ${msg.fromAddr} that we could not match to a guest, so it was not applied.\nSubject: ${msg.subject}\nWords: "${(msg.cleanText ?? "").slice(0, 300)}"`,
        now,
        `unmatched:${msg.id}`,
      );
      await done();
      continue;
    }
    if (msg.kind === "HOST") {
      await done({ note: "host message (not an RSVP)" });
      continue;
    }
    if (msg.kind === "BOUNCE") {
      if (g && !g.bounced) {
        await updateGuest(ctx.db, g, { bounced: true }, "BOUNCED (DSN)", now, msg.id);
        await addNotice(
          ctx.db,
          run.runId,
          "guest email bounced",
          `The email address for ${who} bounced, so we cannot reach them. They will be reported as NO_REPLY${g.vip ? " and escalated to you at close" : ""}.`,
          now,
          `bounce:${g.guestId}`,
        );
      }
      await done();
      continue;
    }
    if (msg.kind === "AUTO") {
      await done(); // X-30: not a reply, never answered
      continue;
    }
    if (!g) {
      await done({ kind: "UNMATCHED" });
      continue;
    }
    if (closed) {
      // RPL-12 / D-13 / X-34 / X-45
      await done({ kind: "LATE" });
      if (ctx.config.flags.F09_LATE_NOTICE) {
        await addNotice(
          ctx.db,
          run.runId,
          "reply received after close",
          `${who} replied after RSVPs closed, so the reply was not applied and the final headcount is unchanged.\nTheir words: "${(msg.cleanText ?? "").slice(0, 300)}"`,
          now,
          `late:${msg.id}`,
        );
      }
      continue;
    }
    if (blocked.has(g.guestId)) continue;
    let result;
    try {
      result = await ctx.classifier.classify({
        text: msg.cleanText ?? "",
        calendar: msg.headers["x-calendar"] ?? null,
        clarificationQuestion: g.clarificationSent
          ? g.clarifyQuestion === "party"
            ? CLARIFY_PARTY
            : g.clarifyQuestion === "both"
              ? `${CLARIFY_ATTENDANCE} ${CLARIFY_PARTY}`
              : CLARIFY_ATTENDANCE
          : null,
      });
    } catch (e) {
      if (!(e instanceof LlmUnavailableError)) throw e;
      // X-50: requeue for the next tick; the clarification budget is untouched (TC-C10).
      blocked.add(g.guestId);
      await ctx.db
        .update(inbound)
        .set({ attempts: msg.attempts + 1 })
        .where(eq(inbound.id, msg.id));
      ctx.log.warn("classify.unavailable", {
        runId: run.runId,
        guestId: g.guestId,
        inboundId: msg.id,
      });
      continue;
    }
    const c = result.classification;
    await ctx.db.insert(classifications).values({
      inboundId: msg.id,
      runId: run.runId,
      model: result.model,
      promptVersion: result.promptVersion,
      output: c,
      raw: result.raw as object,
      confidence: Math.round(c.confidence * 100),
      latencyMs: result.latencyMs,
      tokens: result.tokens,
      rulesApplied: result.applied,
      createdAt: now,
    });
    if (result.tokens)
      await ctx.db
        .update(events)
        .set({ llmTokens: sql`${events.llmTokens} + ${result.tokens}` })
        .where(eq(events.runId, run.runId));
    if (c.auto_reply && !c.opt_out) {
      await done({ kind: "AUTO" });
      const otherReplies = await ctx.db
        .select({ id: inbound.id })
        .from(inbound)
        .where(
          and(
            eq(inbound.runId, run.runId),
            eq(inbound.guestId, g.guestId),
            eq(inbound.kind, "REPLY"),
            lt(inbound.id, msg.id),
          ),
        );
      if (!otherReplies.length && g.state === "INVITED") {
        await ctx.db
          .update(guests)
          .set({ firstReplyAt: null })
          .where(and(eq(guests.runId, run.runId), eq(guests.guestId, g.guestId)));
      }
      continue;
    }
    await applyReply(ctx, run, g, msg, c);
    await done();
    processed++;
  }
  return processed;
}

// ---------------------------------------------------------------- clarifications (CLR-01..CLR-09)
/** F-01: acknowledge each applied ATTENDING reply once (before close; guard blocks suppressed guests). */
export async function sendAcks(ctx: Ctx, run: EventRow): Promise<number> {
  if (!ctx.config.flags.F01_ACK) return 0;
  const now = ctx.clock.now();
  if (!run.closeAt || now >= run.closeAt) return 0;
  const due = await ctx.db
    .select()
    .from(guests)
    .where(and(eq(guests.runId, run.runId), eq(guests.ackPending, true)))
    .orderBy(asc(guests.rosterIndex));
  let sent = 0;
  for (const g of due) {
    const n = g.acksSent + 1;
    const out = await send(
      ctx,
      { kind: "event", run },
      {
        to: g.emailNorm,
        recipient: { kind: "guest", guestId: g.guestId },
        type: "ACK",
        seq: n,
        ...ackEmail(ev(run), g.name, 1 + (g.plusOnes ?? 0)),
        precheck: (_tx, fresh) => !!fresh && fresh.ackPending && fresh.state === "ATTENDING_INTENT",
        onSent: async (tx, at) => {
          const [fresh] = await tx
            .select()
            .from(guests)
            .where(and(eq(guests.runId, g.runId), eq(guests.guestId, g.guestId)));
          await updateGuest(
            tx,
            fresh,
            { ackPending: false, acksSent: n, lastEmailAt: at },
            `ACK ${n} sent`,
            at,
          );
        },
      },
    );
    if (out === "sent") sent++;
    if (out === "suppressed" || out === "skipped" || out === "failed") {
      await ctx.db
        .update(guests)
        .set({ ackPending: false })
        .where(and(eq(guests.runId, g.runId), eq(guests.guestId, g.guestId)));
    }
  }
  return sent;
}

export async function sendClarifications(ctx: Ctx, run: EventRow): Promise<number> {
  const now = ctx.clock.now();
  if (!run.closeAt || now >= run.closeAt) return 0; // CLR-09
  const due = await ctx.db
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.runId, run.runId),
        eq(guests.state, "UNCLEAR_PENDING"),
        eq(guests.clarificationSent, false),
        eq(guests.suppressed, false),
      ),
    )
    .orderBy(asc(guests.rosterIndex));
  let sent = 0;
  for (const g of due) {
    const q = (g.clarifyQuestion as "attendance" | "party" | "both" | null) ?? "attendance";
    const r = clarifyEmail(ev(run), g.name, q);
    const out = await send(
      ctx,
      { kind: "event", run },
      {
        to: g.emailNorm,
        recipient: { kind: "guest", guestId: g.guestId },
        type: "CLARIFY",
        seq: 1,
        ...r,
        precheck: (_tx, fresh) =>
          !!fresh && fresh.state === "UNCLEAR_PENDING" && !fresh.clarificationSent,
        onSent: async (tx, at) => {
          const [fresh] = await tx
            .select()
            .from(guests)
            .where(and(eq(guests.runId, g.runId), eq(guests.guestId, g.guestId)));
          await updateGuest(
            tx,
            fresh,
            { clarificationSent: true, state: "AWAITING_CLARIFICATION", lastEmailAt: at },
            `CLARIFY sent (${q})`,
            at,
          );
        },
      },
    );
    if (out === "sent") sent++;
  }
  return sent;
}

// ---------------------------------------------------------------- reminders (REM-01..REM-10)
export async function sendReminders(ctx: Ctx, run: EventRow): Promise<number> {
  const now = ctx.clock.now();
  if (!run.closeAt || now >= run.closeAt) return 0; // REM-04
  const candidates = await ctx.db
    .select()
    .from(guests)
    .where(
      and(
        eq(guests.runId, run.runId),
        eq(guests.state, "INVITED"),
        isNull(guests.firstReplyAt),
        eq(guests.suppressed, false),
        eq(guests.bounced, false),
        lt(guests.remindersSent, ctx.config.MAX_REMINDERS),
      ),
    )
    .orderBy(asc(guests.rosterIndex));
  let sent = 0;
  for (const g of candidates) {
    if (!g.lastEmailAt) continue;
    const dueAt = addMinutes(g.lastEmailAt, run.gapMin); // D-21: from the previous email to this guest
    if (dueAt > now) continue;
    if (dueAt >= run.closeAt) continue; // D-22: due exactly at close is not sent
    const n = g.remindersSent + 1;
    const r = reminderEmail(ev(run), g.name);
    const out = await send(
      ctx,
      { kind: "event", run },
      {
        to: g.emailNorm,
        recipient: { kind: "guest", guestId: g.guestId },
        type: "REMINDER",
        seq: n,
        ...r,
        precheck: (_tx, fresh) =>
          !!fresh &&
          fresh.firstReplyAt === null &&
          fresh.remindersSent === g.remindersSent &&
          fresh.state === "INVITED",
        onSent: async (tx, at) => {
          await updateGuest(tx, g, { remindersSent: n, lastEmailAt: at }, `REMINDER ${n} sent`, at);
        },
      },
    );
    if (out === "sent") sent++;
  }
  return sent;
}

// ---------------------------------------------------------------- the tick
async function acquireLease(ctx: Ctx, runId: string, owner: string): Promise<boolean> {
  const now = ctx.clock.now();
  return ctx.db.transaction(async (tx) => {
    const res = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${runId})) as ok`);
    const rows =
      (res as unknown as { rows: { ok: boolean }[] }).rows ?? (res as unknown as { ok: boolean }[]);
    if (!rows[0]?.ok) return false;
    const got = await tx
      .update(events)
      .set({ leaseOwner: owner, leaseUntil: new Date(now.getTime() + 55_000) })
      .where(
        and(
          eq(events.runId, runId),
          or(isNull(events.leaseUntil), lt(events.leaseUntil, now), eq(events.leaseOwner, owner)),
        ),
      )
      .returning({ runId: events.runId });
    return got.length === 1;
  });
}

async function releaseLease(ctx: Ctx, runId: string, owner: string) {
  await ctx.db
    .update(events)
    .set({ leaseOwner: null, leaseUntil: null })
    .where(and(eq(events.runId, runId), eq(events.leaseOwner, owner)));
}

/** Runs the per-event steps for one event (used by tick, the simulation console and fast-forward). */
export async function runEvent(
  baseCtx: Ctx,
  runId: string,
  owner = `w-${Math.random().toString(36).slice(2, 10)}`,
): Promise<{ sent: number; processed: number; closed: boolean }> {
  // Safety lock first: a worker never even leases an event of the other mail mode.
  const [peek] = await baseCtx.db
    .select({ mailMode: events.mailMode })
    .from(events)
    .where(eq(events.runId, runId));
  if (!peek || !handlesEvent(baseCtx, peek.mailMode))
    return { sent: 0, processed: 0, closed: false };
  if (!(await acquireLease(baseCtx, runId, owner))) return { sent: 0, processed: 0, closed: false };
  try {
    const load = async () =>
      (await baseCtx.db.select().from(events).where(eq(events.runId, runId)))[0];
    let run = await load();
    if (!run) return { sent: 0, processed: 0, closed: false };
    if (!handlesEvent(baseCtx, run.mailMode)) return { sent: 0, processed: 0, closed: false };
    const ctx = eventCtx(baseCtx, run);
    if (run.status !== "ACTIVE") {
      const processed = await processInbound(ctx, run); // late replies -> notices (F-09)
      const { flushAllNoticesAtClose } = await import("../report/notices");
      await flushAllNoticesAtClose(ctx, run);
      return { sent: 0, processed, closed: false };
    }
    let sent = await sendInvites(ctx, run);
    run = await load();
    const processed = await processInbound(ctx, run);
    sent += await sendAcks(ctx, run);
    sent += await sendClarifications(ctx, run);
    sent += await sendReminders(ctx, run);
    await flushNotices(ctx, run);
    run = await load();
    let closed = false;
    if (run.closeAt && ctx.clock.now() >= run.closeAt) {
      closed = await runClose(ctx, run);
    }
    return { sent, processed, closed };
  } finally {
    await releaseLease(baseCtx, runId, owner);
  }
}

export async function tick(ctx: Ctx, source = "cron", onlyRunId?: string): Promise<TickStats> {
  const started = ctx.clock.now();
  const [t] = await ctx.db
    .insert(ticks)
    .values({ source, startedAt: started })
    .returning({ id: ticks.id });
  const stats: TickStats = { fetched: 0, events: 0, processed: 0, sent: 0, closed: 0, errors: [] };
  try {
    stats.fetched = await fetchAndStoreInbound(ctx);
    const active = await ctx.db
      .select({ runId: events.runId })
      .from(events)
      .where(
        onlyRunId
          ? eq(events.runId, onlyRunId)
          : or(
              eq(events.status, "ACTIVE"),
              inArray(
                events.runId,
                ctx.db
                  .select({ r: inbound.runId })
                  .from(inbound)
                  .where(isNull(inbound.processedAt)),
              ),
            ),
      );
    for (const { runId } of active) {
      stats.events++;
      try {
        const r = await runEvent(ctx, runId);
        stats.sent += r.sent;
        stats.processed += r.processed;
        if (r.closed) stats.closed++;
      } catch (e) {
        const msg = e instanceof Error ? `${e.name}` : "error";
        stats.errors.push(`${runId}:${msg}`);
        ctx.log.error("tick.event_failed", { runId, err: msg });
      }
    }
  } finally {
    await ctx.db
      .update(ticks)
      .set({ finishedAt: ctx.clock.now(), stats })
      .where(eq(ticks.id, t.id));
  }
  return stats;
}

export type { GuestRow };
