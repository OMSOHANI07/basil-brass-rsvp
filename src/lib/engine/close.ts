/**
 * Close job (spec 3.2 [4], CAP-*, WL-*, VIP-*, RPT-*, CLR-04, X-50, X-60..X-66, X-75).
 * Phase 1 (once, in a transaction): freeze final statuses, allocate, store the report text and close notices.
 * Phase 2 (idempotent sends): ESCALATIONs -> WAITLIST -> PARTIAL -> notices -> Final headcount.
 * Re-running is always safe: idempotency keys skip what was already sent (X-75).
 */
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import type { Ctx } from "../context";
import { send } from "../mail/guard";
import { partialEmail, stillUnclearNotice, waitlistEmail } from "../mail/templates";
import { escalationFor } from "../report/escalation";
import { formatReport, seatedPeopleOf, type ReportLine } from "../report/final";
import { addNotice, flushAllNoticesAtClose } from "../report/notices";
import { audit, events, guests, inbound } from "../store/schema";
import type { Db, EventRow, GuestRow } from "../store/types";
import type { FinalStatus } from "../types";
import { allocate, CapacityViolationError, type Party } from "./allocator";
import { snapshot, type Snapshot } from "./state";

type Resolved = { guestId: string; status: FinalStatus | "CANDIDATE"; reason: string };

/** Final-intent resolution (spec 3.3 "At close"). Pure: used by the close job and by rebuildReport. */
export function resolveFinal(
  s: Pick<Snapshot, "state">,
  llmUnresolved: boolean,
): Resolved["status"] {
  if (llmUnresolved) return "DECLINED"; // X-50
  switch (s.state) {
    case "ATTENDING_INTENT":
      return "CANDIDATE";
    case "PENDING":
    case "INVITED":
      return "NO_REPLY";
    default:
      return "DECLINED"; // DECLINED, OPTED_OUT, UNCLEAR_PENDING, AWAITING_CLARIFICATION, UNCLEAR_FINAL
  }
}

type GuestView = {
  guestId: string;
  rosterIndex: number;
  vip: boolean;
  snap: Snapshot;
  llmUnresolved: boolean;
};

/** Computes the final allocation + report text from guest snapshots (shared by close and rebuild). */
export function computeOutcome(capacity: number, views: GuestView[]) {
  const sorted = [...views].sort((a, b) => a.rosterIndex - b.rosterIndex);
  const parties: Party[] = [];
  const status = new Map<string, FinalStatus | "CANDIDATE">();
  for (const v of sorted) {
    const st = resolveFinal(v.snap, v.llmUnresolved);
    status.set(v.guestId, st);
    if (st === "CANDIDATE") {
      parties.push({
        guestId: v.guestId,
        vip: v.vip,
        replyTime: v.snap.replyTime ? Date.parse(v.snap.replyTime) : 0,
        row: v.rosterIndex,
        plusOnes: v.snap.plusOnes ?? 0,
      });
    }
  }
  const { result, free, headcount } = allocate(parties, capacity);
  const lines: ReportLine[] = [];
  const seated: { diet: string[] }[] = [];
  const finals = new Map<
    string,
    { status: FinalStatus; seats: number; waitlistedPlusOnes: number }
  >();
  for (const v of sorted) {
    const st = status.get(v.guestId)!;
    if (st === "CANDIDATE") {
      const a = result.get(v.guestId)!;
      finals.set(v.guestId, {
        status: a.status,
        seats: a.seats,
        waitlistedPlusOnes: a.waitlistedPlusOnes,
      });
      lines.push({ guestId: v.guestId, status: a.status, count: a.seats });
      if (a.status === "ATTENDING") seated.push(...seatedPeopleOf(v.snap.people, a.seats));
    } else {
      finals.set(v.guestId, { status: st, seats: 0, waitlistedPlusOnes: 0 });
      lines.push({ guestId: v.guestId, status: st, count: 0 });
    }
  }
  return { report: formatReport(lines, seated), finals, free, headcount, lines };
}

async function guestsOf(db: Db, runId: string): Promise<GuestRow[]> {
  return db.select().from(guests).where(eq(guests.runId, runId)).orderBy(asc(guests.rosterIndex));
}

async function finalize(ctx: Ctx, run: EventRow): Promise<void> {
  const now = ctx.clock.now();
  await ctx.db.transaction(async (txAny) => {
    const tx = txAny as unknown as Db;
    const [fresh] = await tx.select().from(events).where(eq(events.runId, run.runId)).for("update");
    if (fresh.finalizedAt) return;
    const gs = await guestsOf(tx, run.runId);
    // X-50: replies received before close that the classifier never managed to read.
    const stuck = await tx
      .select({ guestId: inbound.guestId, text: inbound.cleanText })
      .from(inbound)
      .where(
        and(
          eq(inbound.runId, run.runId),
          eq(inbound.kind, "REPLY"),
          isNull(inbound.processedAt),
          lt(inbound.receivedAt, run.closeAt!),
        ),
      );
    const stuckIds = new Set(stuck.map((s) => s.guestId!));
    for (const g of gs) {
      if (stuckIds.has(g.guestId)) {
        await tx.insert(audit).values({
          runId: run.runId,
          guestId: g.guestId,
          fromState: g.state,
          toState: g.state,
          reason: "LLM_UNRESOLVED",
          data: snapshot(g),
          at: now,
        });
      }
    }
    let outcome;
    try {
      outcome = computeOutcome(
        run.capacity,
        gs.map((g) => ({
          guestId: g.guestId,
          rosterIndex: g.rosterIndex,
          vip: g.vip,
          snap: snapshot(g),
          llmUnresolved: stuckIds.has(g.guestId),
        })),
      );
    } catch (e) {
      if (e instanceof CapacityViolationError) {
        // X-64: abort, alert the operator, never send a wrong report.
        ctx.log.error("CRITICAL capacity_violation", { runId: run.runId });
        await ctx.db
          .update(events)
          .set({
            operatorAlert: `CRITICAL: allocation failed its capacity check (${e.message}). The report was not sent.`,
          })
          .where(eq(events.runId, run.runId));
      }
      throw e;
    }
    for (const g of gs) {
      const f = outcome.finals.get(g.guestId)!;
      await tx
        .update(guests)
        .set({ finalStatus: f.status, seated: f.seats, waitlistedPlusOnes: f.waitlistedPlusOnes })
        .where(and(eq(guests.runId, run.runId), eq(guests.guestId, g.guestId)));
      await tx.insert(audit).values({
        runId: run.runId,
        guestId: g.guestId,
        fromState: g.state,
        toState: f.status,
        reason: `CLOSE final ${f.status} ${f.seats}${f.waitlistedPlusOnes ? ` (+${f.waitlistedPlusOnes} waitlisted)` : ""}`,
        data: { ...snapshot(g), final: f },
        at: now,
      });
    }
    await tx
      .update(events)
      .set({ finalizedAt: now, reportText: outcome.report, freeSeats: outcome.free })
      .where(eq(events.runId, run.runId));
    await tx.insert(audit).values({
      runId: run.runId,
      reason: `CLOSE allocated headcount=${outcome.headcount} free=${outcome.free}`,
      at: now,
    });

    // ---- close-time host notices (CLR-04, WL-05, DEC-05, X-50, X-60, X-61, X-63, X-66)
    const by = new Map(gs.map((g) => [g.guestId, g]));
    const label = (g: GuestRow) => `${g.guestId} ${g.name} (${g.vip ? "VIP" : "not VIP"})`;
    const stillUnclear = gs.filter(
      (g) =>
        !stuckIds.has(g.guestId) &&
        g.clarificationSent &&
        ["AWAITING_CLARIFICATION", "UNCLEAR_FINAL", "UNCLEAR_PENDING"].includes(g.state),
    );
    if (stillUnclear.length) {
      const n = stillUnclearNotice(
        stillUnclear.map((g) => ({
          guestId: g.guestId,
          name: g.name,
          vip: g.vip,
          lastReply: g.lastReplyText ?? "",
        })),
      );
      await addNotice(tx, run.runId, n.topic, n.body, now, "close:unclear", true);
    }
    const tooLate = gs.filter(
      (g) => !stuckIds.has(g.guestId) && !g.clarificationSent && g.state === "UNCLEAR_PENDING",
    );
    if (tooLate.length) {
      await addNotice(
        tx,
        run.runId,
        "unclear replies too late to follow up",
        [
          "These guests sent an unclear reply too close to the deadline for a follow-up, so they are counted as not attending:",
          "",
          ...tooLate.map(
            (g) => `${label(g)}: "${(g.lastReplyText ?? "").replace(/\s+/g, " ").trim()}"`,
          ),
          "",
          "You may want to contact them personally.",
        ].join("\n"),
        now,
        "close:toolate",
        true,
      );
    }
    if (stuck.length) {
      await addNotice(
        tx,
        run.runId,
        "replies we could not read",
        [
          "Our reply reader was unavailable for these guests' last messages, so they are counted as not attending. Please check them manually:",
          "",
          ...[...stuckIds].map((id) => {
            const g = by.get(id)!;
            const words =
              stuck
                .filter((s) => s.guestId === id)
                .map((s) => s.text ?? "")
                .pop() ?? "";
            return `${label(g)}: "${words.replace(/\s+/g, " ").trim().slice(0, 300)}"`;
          }),
        ].join("\n"),
        now,
        "close:llm",
        true,
      );
    }
    const affected = gs.filter((g) => {
      const f = outcome.finals.get(g.guestId)!;
      return f.status === "WAITLISTED" || f.waitlistedPlusOnes > 0;
    });
    if (affected.length) {
      const lines = affected.map((g) => {
        const f = outcome.finals.get(g.guestId)!;
        return f.status === "WAITLISTED"
          ? `${label(g)}: WAITLISTED (party of ${1 + (g.plusOnes ?? 0)})`
          : `${label(g)}: partly seated - ${f.seats} seat(s) confirmed, ${f.waitlistedPlusOnes} of their guests waitlisted`;
      });
      await addNotice(
        tx,
        run.runId,
        "waitlist and partly seated parties",
        [
          "The venue is full. These parties did not fully fit (strict first come, first served, VIPs first):",
          "",
          ...lines,
        ].join("\n"),
        now,
        "close:waitlist",
        true,
      );
    }
    const big = gs.filter(
      (g) =>
        outcome.finals.get(g.guestId)!.status !== "DECLINED" &&
        g.state === "ATTENDING_INTENT" &&
        1 + (g.plusOnes ?? 0) > run.capacity,
    );
    if (big.length) {
      await addNotice(
        tx,
        run.runId,
        "party larger than the venue",
        big
          .map(
            (g) =>
              `${label(g)} asked for a party of ${1 + (g.plusOnes ?? 0)}, more than the venue capacity of ${run.capacity}.`,
          )
          .join("\n"),
        now,
        "close:big",
        true,
      );
    }
    const optedOut = affected.filter((g) => g.suppressed);
    if (optedOut.length) {
      await addNotice(
        tx,
        run.runId,
        "opted-out guests to tell personally",
        [
          "These guests asked not to be emailed, so we could not tell them about the waitlist. Please let them know personally:",
          "",
          ...optedOut.map((g) => {
            const f = outcome.finals.get(g.guestId)!;
            return `${label(g)}: ${f.status === "WAITLISTED" ? "WAITLISTED" : `${f.seats} seat(s) confirmed, ${f.waitlistedPlusOnes} waitlisted`}`;
          }),
        ].join("\n"),
        now,
        "close:optedout",
        true,
      );
    }
  });
}

/** Returns true once the Final headcount has been sent (event CLOSED). */
export async function runClose(ctx: Ctx, run0: EventRow): Promise<boolean> {
  await finalize(ctx, run0);
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, run0.runId));
  if (run.status === "CLOSED") return true;
  const gs = await guestsOf(ctx.db, run.runId);
  const scope = { kind: "event" as const, run };
  const evInfo = { eventId: run.eventId, eventName: run.eventName, closeAt: run.closeAt! };

  // VIP-01/02: one escalation per silent VIP, before the report.
  for (const g of gs.filter((x) => x.vip && x.finalStatus === "NO_REPLY")) {
    const r = await escalationFor(ctx.db, run, g);
    await send(ctx, scope, {
      to: run.hostEmail,
      recipient: { kind: "host" },
      type: "ESCALATION",
      seq: g.rosterIndex + 1,
      ...r,
    });
  }
  // WL-01/02/04
  for (const g of gs.filter((x) => x.finalStatus === "WAITLISTED")) {
    await send(ctx, scope, {
      to: g.emailNorm,
      recipient: { kind: "guest", guestId: g.guestId },
      type: "WAITLIST",
      seq: 1,
      ...waitlistEmail(evInfo, g.name),
    });
  }
  // WL-05
  for (const g of gs.filter(
    (x) => x.finalStatus === "ATTENDING" && (x.waitlistedPlusOnes ?? 0) > 0,
  )) {
    await send(ctx, scope, {
      to: g.emailNorm,
      recipient: { kind: "guest", guestId: g.guestId },
      type: "PARTIAL",
      seq: 1,
      ...partialEmail(evInfo, g.name, g.seated ?? 1, g.waitlistedPlusOnes ?? 0),
    });
  }
  await flushAllNoticesAtClose(ctx, run);
  // RPT-01: exactly one Final headcount, plain text, from the stored deterministic text (RPT-09).
  const out = await send(ctx, scope, {
    to: run.hostEmail,
    recipient: { kind: "host" },
    type: "FINAL_REPORT",
    seq: 1,
    subject: `[${run.eventId}] Final headcount`,
    text: run.reportText!,
    onSent: async (tx, at) => {
      await tx
        .update(events)
        .set({ status: "CLOSED", closedAt: at, reportSentAt: at })
        .where(eq(events.runId, run.runId));
      await tx
        .insert(audit)
        .values({ runId: run.runId, reason: "FINAL_REPORT sent; event CLOSED", at });
    },
  });
  return out === "sent" || out === "duplicate";
}

/**
 * DATA-04 / E-A15: rebuilds the report purely from the audit log — the last pre-close snapshot of each
 * guest plus LLM_UNRESOLVED markers — and the immutable roster (order, VIP flag, capacity).
 */
export async function rebuildReport(db: Db, runId: string): Promise<string> {
  const [run] = await db.select().from(events).where(eq(events.runId, runId));
  const gs = await guestsOf(db, runId);
  const rows = await db.select().from(audit).where(eq(audit.runId, runId)).orderBy(asc(audit.id));
  const views: GuestView[] = gs.map((g) => {
    let snap: Snapshot = {
      state: "PENDING",
      plusOnes: null,
      people: null,
      replyTime: null,
      suppressed: false,
      clarificationSent: false,
      firstReplyAt: null,
      bounced: false,
    };
    let llm = false;
    for (const a of rows) {
      if (a.guestId !== g.guestId) continue;
      if (a.reason.startsWith("CLOSE final")) break;
      if (a.reason === "LLM_UNRESOLVED") llm = true;
      if (a.data) snap = a.data as Snapshot;
    }
    return { guestId: g.guestId, rosterIndex: g.rosterIndex, vip: g.vip, snap, llmUnresolved: llm };
  });
  return computeOutcome(run.capacity, views).report;
}
