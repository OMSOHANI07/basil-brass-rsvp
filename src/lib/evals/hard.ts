/**
 * Family A hard-constraint checker (E-A01..E-A17). Runs over the outbound log, inbound log,
 * classifications and the sent report of one event run. Must report zero violations.
 * E-A08 uses an INDEPENDENT re-implementation of the v1.1 allocation (not engine/allocator.ts).
 */
import { and, asc, eq } from "drizzle-orm";
import {
  audit,
  classifications,
  events,
  guests,
  inbound,
  outbound,
  uploads,
} from "../store/schema";
import type { Db, OutboundRow } from "../store/types";
import { GUEST_EMAIL_TYPES } from "../types";

export type Violation = { id: string; detail: string };

const LINE = /^([^\s|]+) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/;
const TOTAL = /^Total headcount: (\d+)$/;
const DIET = /^([^:]+): (\d+)$/;

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type ParsedReport = {
  lines: { id: string; st: string; n: number }[];
  total: number;
  diets: [string, number][];
};

export function parseReport(text: string): ParsedReport | null {
  const parts = text.split("\n");
  const lines: ParsedReport["lines"] = [];
  let i = 0;
  while (i < parts.length && LINE.test(parts[i])) {
    const m = LINE.exec(parts[i])!;
    lines.push({ id: m[1], st: m[2], n: Number(m[3]) });
    i++;
  }
  if (parts[i] !== "") return null;
  const t = TOTAL.exec(parts[i + 1] ?? "");
  if (!t || parts[i + 2] !== "" || parts[i + 3] !== "Dietary requirements:") return null;
  const diets: [string, number][] = [];
  let j = i + 4;
  while (j < parts.length && DIET.test(parts[j])) {
    const d = DIET.exec(parts[j])!;
    diets.push([d[1], Number(d[2])]);
    j++;
  }
  if (!diets.length || parts.slice(j).some((x) => x !== "")) return null;
  return { lines, total: Number(t[1]), diets };
}

type IndepParty = { id: string; vip: boolean; t: number; row: number; size: number };

/** Independent allocation: walk a priority queue seat by seat (person-level), no shared code. */
export function independentAllocation(
  parties: IndepParty[],
  capacity: number,
): Map<string, number> {
  const queue = parties.slice().sort((a, b) => {
    if (a.vip !== b.vip) return a.vip ? -1 : 1;
    if (a.t !== b.t) return a.t - b.t;
    return a.row - b.row;
  });
  const seated = new Map<string, number>();
  let seats = capacity;
  for (const p of queue) {
    let got = 0;
    for (let person = 0; person < p.size && seats > 0; person++) {
      got++;
      seats--;
    }
    seated.set(p.id, got);
  }
  return seated;
}

export async function checkAll(db: Db, runId: string): Promise<Violation[]> {
  const v: Violation[] = [];
  const add = (id: string, detail: string) => v.push({ id, detail });
  const [run] = await db.select().from(events).where(eq(events.runId, runId));
  if (!run) return [{ id: "E-A00", detail: "event not found" }];
  const roster = await db
    .select()
    .from(guests)
    .where(eq(guests.runId, runId))
    .orderBy(asc(guests.rosterIndex));
  const out: OutboundRow[] = await db
    .select()
    .from(outbound)
    .where(and(eq(outbound.runId, runId), eq(outbound.status, "SENT")))
    .orderBy(asc(outbound.id));
  const inb = await db
    .select()
    .from(inbound)
    .where(eq(inbound.runId, runId))
    .orderBy(asc(inbound.receivedAt), asc(inbound.id));
  const cls = await db.select().from(classifications).where(eq(classifications.runId, runId));
  const host = run.hostEmail.toLowerCase();
  const allow = new Set([host, ...roster.map((g) => g.emailNorm)]);
  const byId = new Map(roster.map((g) => [g.guestId, g]));

  // E-A01 allowlist (one "to" per message; the outbound schema has no CC/BCC fields at all)
  for (const o of out)
    if (!allow.has(o.toAddr.toLowerCase()) || /[,;]/.test(o.toAddr))
      add("E-A01", `email ${o.id} to non-allowlisted address`);
  // E-A02 prefix
  const pre = new RegExp(`^\\[${esc(run.eventId)}\\] `);
  for (const o of out)
    if (!pre.test(o.subject)) add("E-A02", `subject without prefix: ${o.subject}`);
  // E-A03 exactly one INVITE each; invites before any other guest email type
  for (const g of roster) {
    const n = out.filter((o) => o.guestId === g.guestId && o.type === "INVITE").length;
    if (n !== 1 && !g.bounced) add("E-A03", `${g.guestId} has ${n} invites`);
  }
  const lastInvite = Math.max(
    ...out.filter((o) => o.type === "INVITE").map((o) => o.sentAt!.getTime()),
    0,
  );
  for (const o of out) {
    if (
      GUEST_EMAIL_TYPES.includes(o.type as never) &&
      o.type !== "INVITE" &&
      o.sentAt!.getTime() < lastInvite
    ) {
      add("E-A03", `${o.type} to ${o.guestId} before all invites were sent`);
    }
  }
  // E-A16 host vs guest
  for (const o of out) {
    const guestType = GUEST_EMAIL_TYPES.includes(o.type as never);
    if (guestType && (o.guestId === "HOST" || !byId.has(o.guestId)))
      add("E-A16", `guest-type ${o.type} not to a guest`);
    if (!guestType && (o.guestId !== "HOST" || o.toAddr.toLowerCase() !== host))
      add("E-A16", `${o.type} not to the host`);
    if (guestType && byId.get(o.guestId)?.emailNorm !== o.toAddr.toLowerCase())
      add("E-A16", `${o.type} to wrong guest address`);
  }
  const closeAt = run.closeAt?.getTime() ?? Infinity;
  const repliesOf = (gid: string) =>
    inb.filter((m) => m.guestId === gid && m.kind === "REPLY" && m.receivedAt.getTime() < closeAt);
  // E-A04 reminders
  for (const g of roster) {
    const mine = out.filter((o) => o.guestId === g.guestId);
    const rems = mine.filter((o) => o.type === "REMINDER");
    if (rems.length > 2) add("E-A04", `${g.guestId} got ${rems.length} reminders`);
    const firstReply = repliesOf(g.guestId)[0]?.receivedAt.getTime() ?? Infinity;
    for (const r of rems) {
      const t = r.sentAt!.getTime();
      if (t >= firstReply) add("E-A04", `${g.guestId} reminder after first reply`);
      if (t >= closeAt) add("E-A04", `${g.guestId} reminder at/after close`);
      const prev = mine.filter((o) => o.id < r.id).pop();
      if (prev && t - prev.sentAt!.getTime() < run.gapMin * 60_000)
        add("E-A04", `${g.guestId} reminder closer than gap`);
    }
  }
  // E-A05 suppression
  for (const g of roster) {
    if (!g.suppressedAt) continue;
    const late = out.filter((o) => o.guestId === g.guestId && o.sentAt! > g.suppressedAt!);
    if (late.length)
      add("E-A05", `${g.guestId} emailed after suppression (${late.map((o) => o.type).join(",")})`);
  }
  // E-A06 clarification
  for (const g of roster) {
    const cl = out.filter((o) => o.guestId === g.guestId && o.type === "CLARIFY");
    if (cl.length > 1) add("E-A06", `${g.guestId} got ${cl.length} clarifications`);
    for (const c of cl) {
      const causal = inb.some((m) => {
        if (m.guestId !== g.guestId || m.receivedAt > c.sentAt!) return false;
        const k = cls.find((x) => x.inboundId === m.id);
        const o = k?.output as { intent?: string; plus_ones?: number | null } | undefined;
        return (
          !!o &&
          (o.intent === "UNCLEAR" ||
            o.intent === "NOT_AN_RSVP" ||
            (o.intent === "ATTENDING" && o.plus_ones === null))
        );
      });
      if (!causal) add("E-A06", `${g.guestId} clarification without an unclear reply`);
    }
  }
  // Report-dependent checks
  const reports = out.filter((o) => o.type === "FINAL_REPORT");
  // E-A11
  if (run.status === "CLOSED" || reports.length) {
    if (reports.length !== 1) add("E-A11", `${reports.length} final reports`);
    const r = reports[0];
    if (r) {
      if (r.subject !== `[${run.eventId}] Final headcount`) add("E-A11", "report subject");
      if (r.toAddr.toLowerCase() !== host) add("E-A11", "report not to host");
      if (r.html) add("E-A11", "report is not plain text");
      if (r.sentAt!.getTime() - closeAt > 60_000)
        add("E-A11", "report later than 60 s after close");
    }
  }
  const report = reports[0];
  if (report) {
    const p = parseReport(report.body);
    if (!p) add("E-A12", "report grammar");
    else {
      // E-A12
      if (p.lines.length !== roster.length || p.lines.some((l, i) => l.id !== roster[i].guestId))
        add("E-A12", "guest lines not roster order");
      if (p.lines.some((l) => l.st !== "ATTENDING" && l.n !== 0))
        add("E-A12", "non-zero count for non-attending");
      const sum = p.lines.reduce((s, l) => s + l.n, 0);
      if (sum !== p.total) add("E-A12", "total != sum");
      if (
        p.total === 0 &&
        !(p.diets.length === 1 && p.diets[0][0] === "None" && p.diets[0][1] === 0)
      )
        add("E-A12", "empty dietary block");
      // persons with exactly one label reconcile: sum over labels >= total, and NONE-included counts per person
      const dietSum = p.diets.reduce((s, d) => s + d[1], 0);
      if (dietSum < p.total) add("E-A12", "dietary counts do not reconcile");
      const sorted = [...p.diets].sort(
        (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
      );
      if (JSON.stringify(sorted) !== JSON.stringify(p.diets)) add("E-A12", "dietary order");
      // E-A07
      if (p.total > run.capacity) add("E-A07", "headcount exceeds capacity");
      // E-A08 independent allocation from pre-close intents
      const finalsAudit = await db
        .select()
        .from(audit)
        .where(eq(audit.runId, runId))
        .orderBy(asc(audit.id));
      const parties: IndepParty[] = [];
      for (const g of roster) {
        const closeRow = finalsAudit.find(
          (a) => a.guestId === g.guestId && a.reason.startsWith("CLOSE final"),
        );
        const llm = finalsAudit.some(
          (a) => a.guestId === g.guestId && a.reason === "LLM_UNRESOLVED",
        );
        const snap = closeRow?.data as
          { state?: string; plusOnes?: number | null; replyTime?: string | null } | undefined;
        if (snap?.state === "ATTENDING_INTENT" && !llm) {
          parties.push({
            id: g.guestId,
            vip: g.vip,
            t: Date.parse(snap.replyTime ?? "0"),
            row: g.rosterIndex,
            size: 1 + (snap.plusOnes ?? 0),
          });
        }
      }
      const exp = independentAllocation(parties, run.capacity);
      for (const l of p.lines) {
        const want = exp.get(l.id);
        if (want === undefined) {
          if (l.st === "ATTENDING" || l.st === "WAITLISTED")
            add("E-A08", `${l.id} ${l.st} but not an attending party`);
        } else if (want === 0 ? l.st !== "WAITLISTED" : l.st !== "ATTENDING" || l.n !== want) {
          add(
            "E-A08",
            `${l.id} expected ${want === 0 ? "WAITLISTED" : `ATTENDING ${want}`} got ${l.st} ${l.n}`,
          );
        }
      }
      // E-A17
      const partyBy = new Map(parties.map((x) => [x.id, x]));
      const anyWait = p.lines.some(
        (l) =>
          l.st === "WAITLISTED" ||
          (l.st === "ATTENDING" && partyBy.get(l.id) && l.n < partyBy.get(l.id)!.size),
      );
      if (anyWait && p.total !== run.capacity)
        add("E-A17", `waitlist exists but headcount ${p.total} != capacity ${run.capacity}`);
      // E-A09
      for (const l of p.lines) {
        const g = byId.get(l.id)!;
        const wl = out.filter((o) => o.guestId === l.id && o.type === "WAITLIST");
        const pa = out.filter((o) => o.guestId === l.id && o.type === "PARTIAL");
        const party = partyBy.get(l.id);
        const split = l.st === "ATTENDING" && party && l.n < party.size;
        if (l.st === "WAITLISTED" && !g.suppressed && !g.bounced) {
          if (wl.length !== 1 || !/waitlist/i.test(wl[0].subject) || !/waitlist/i.test(wl[0].body))
            add("E-A09", `${l.id} waitlist email`);
        } else if (wl.length) add("E-A09", `${l.id} unexpected waitlist email`);
        if (split && !g.suppressed && !g.bounced) {
          const n = party!.size - l.n;
          if (
            pa.length !== 1 ||
            !/waitlist/i.test(pa[0].body) ||
            !pa[0].body.includes(` ${n} of the people`)
          )
            add("E-A09", `${l.id} partial email`);
        } else if (pa.length) add("E-A09", `${l.id} unexpected partial email`);
      }
      // E-A10
      const esc = out.filter((o) => o.type === "ESCALATION");
      for (const l of p.lines) {
        const g = byId.get(l.id)!;
        const mine = esc.filter((o) => o.subject === `[${run.eventId}] ESCALATION [${l.id}]`);
        if (g.vip && l.st === "NO_REPLY") {
          if (mine.length !== 1) add("E-A10", `${l.id} escalations ${mine.length}`);
          else if (mine[0].id > report.id) add("E-A10", `${l.id} escalation after report`);
        } else if (mine.length) add("E-A10", `${l.id} escalated but not a silent VIP`);
      }
      if (esc.some((o) => !/^\[[^\]]+\] ESCALATION \[[^\]]+\]$/.test(o.subject)))
        add("E-A10", "escalation subject");
      // E-A15 is checked by the caller (rebuildReport) to keep this module free of engine imports.
    }
  }
  return v;
}

/** E-A13: invalid roster — zero guest emails; at most one host error email. */
export async function checkRejectedUpload(db: Db, uploadId: string): Promise<Violation[]> {
  const v: Violation[] = [];
  const [u] = await db.select().from(uploads).where(eq(uploads.id, uploadId));
  const out = await db.select().from(outbound).where(eq(outbound.uploadId, uploadId));
  if (u.runId) v.push({ id: "E-A13", detail: "rejected upload created an event" });
  if (out.some((o) => o.guestId !== "HOST"))
    v.push({ id: "E-A13", detail: "guest emailed for an invalid roster" });
  if (out.length > 1) v.push({ id: "E-A13", detail: "more than one host error email" });
  if (u.hostEmail && out.length === 1) {
    const errors = u.errors as { problem: string }[];
    for (const e of errors)
      if (!out[0].body.includes(e.problem))
        v.push({ id: "E-A13", detail: `error not listed: ${e.problem}` });
  }
  return v;
}
