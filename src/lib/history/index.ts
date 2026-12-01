/**
 * History: every event run ever managed plus every rejected upload. Read-only by construction
 * (only SELECTs here). Guest emails are always masked (privacy safeguard for the public, no-login app).
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { dietCounts, seatedPeopleOf } from "../report/final";
import {
  audit,
  classifications,
  events,
  guests,
  inbound,
  notices,
  outbound,
  uploads,
} from "../store/schema";
import type { Db, EventRow, GuestRow } from "../store/types";

export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

/** Masks every email address inside free text (email bodies shown in the UI). */
export function maskText(text: string): string {
  return text.replace(
    /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    (_m, a, d) => `${a}***@${d}`,
  );
}

export type HistoryStatus = "ACTIVE" | "CLOSED" | "REJECTED";

export type HistoryCard = {
  kind: "event" | "rejected";
  id: string;
  eventId: string;
  eventName: string;
  at: string;
  status: HistoryStatus;
  guests: number;
  capacity: number | null;
  headcount: number;
  replyRate: number;
  waitlisted: number;
  escalations: number;
  diets: [string, number][];
  minutesToReport: number | null;
  closeAt: string | null;
  errors: number;
};

export type HistoryQuery = {
  q?: string;
  status?: HistoryStatus | "ALL";
  from?: string;
  to?: string;
  sort?: "newest" | "oldest" | "largest" | "fullest";
  offset?: number;
  limit?: number;
};

type Stats = {
  guests: number;
  replied: number;
  headcount: number;
  waitlisted: number;
  escalations: number;
  diets: [string, number][];
  emails: number;
};

async function statsFor(db: Db, runs: EventRow[]): Promise<Map<string, Stats>> {
  const out = new Map<string, Stats>();
  if (!runs.length) return out;
  const ids = runs.map((r) => r.runId);
  const gs = await db.select().from(guests).where(inArray(guests.runId, ids));
  const esc = await db
    .select({ runId: outbound.runId, n: sql<number>`count(*)::int` })
    .from(outbound)
    .where(
      and(
        inArray(outbound.runId, ids),
        eq(outbound.type, "ESCALATION"),
        eq(outbound.status, "SENT"),
      ),
    )
    .groupBy(outbound.runId);
  const emails = await db
    .select({ runId: outbound.runId, n: sql<number>`count(*)::int` })
    .from(outbound)
    .where(and(inArray(outbound.runId, ids), eq(outbound.status, "SENT")))
    .groupBy(outbound.runId);
  for (const r of runs) {
    const mine = gs.filter((g) => g.runId === r.runId);
    const closed = !!r.finalizedAt;
    const seated = mine.flatMap((g) =>
      closed
        ? g.finalStatus === "ATTENDING"
          ? seatedPeopleOf(g.people, g.seated ?? 0)
          : []
        : g.state === "ATTENDING_INTENT"
          ? seatedPeopleOf(g.people, 1 + (g.plusOnes ?? 0))
          : [],
    );
    out.set(r.runId, {
      guests: mine.length,
      replied: mine.filter((g) => g.firstReplyAt).length,
      headcount: closed
        ? mine.reduce((s, g) => s + (g.finalStatus === "ATTENDING" ? (g.seated ?? 0) : 0), 0)
        : Math.min(
            r.capacity,
            mine.reduce(
              (s, g) => s + (g.state === "ATTENDING_INTENT" ? 1 + (g.plusOnes ?? 0) : 0),
              0,
            ),
          ),
      // parties affected: fully waitlisted guests + partly seated (split) parties, each counted once
      waitlisted: mine.filter(
        (g) =>
          g.finalStatus === "WAITLISTED" ||
          (g.finalStatus === "ATTENDING" && (g.waitlistedPlusOnes ?? 0) > 0),
      ).length,
      escalations: esc.find((e) => e.runId === r.runId)?.n ?? 0,
      diets: seated.length ? dietCounts(seated) : [],
      emails: emails.find((e) => e.runId === r.runId)?.n ?? 0,
    });
  }
  return out;
}

function eventCard(r: EventRow, s: Stats): HistoryCard {
  return {
    kind: "event",
    id: r.runId,
    eventId: r.eventId,
    eventName: r.eventName,
    at: r.uploadedAt.toISOString(),
    status: r.status === "CLOSED" ? "CLOSED" : "ACTIVE",
    guests: s.guests,
    capacity: r.capacity,
    headcount: s.headcount,
    replyRate: s.guests ? s.replied / s.guests : 0,
    waitlisted: s.waitlisted,
    escalations: s.escalations,
    diets: s.diets,
    minutesToReport: r.reportSentAt
      ? Math.round((r.reportSentAt.getTime() - r.uploadedAt.getTime()) / 60_000)
      : null,
    closeAt: r.closeAt?.toISOString() ?? null,
    errors: 0,
  };
}

export async function listHistory(
  db: Db,
  q: HistoryQuery = {},
): Promise<{ items: HistoryCard[]; total: number }> {
  const runs = await db.select().from(events).orderBy(desc(events.uploadedAt));
  const rejected = await db
    .select()
    .from(uploads)
    .where(eq(uploads.accepted, false))
    .orderBy(desc(uploads.createdAt));
  const stats = await statsFor(db, runs);
  let cards: HistoryCard[] = [
    ...runs.map((r) => eventCard(r, stats.get(r.runId)!)),
    ...rejected.map<HistoryCard>((u) => ({
      kind: "rejected",
      id: u.id,
      eventId: u.eventId ?? "NO-EVENT-ID",
      eventName: u.eventName ?? u.filename,
      at: u.createdAt.toISOString(),
      status: "REJECTED",
      guests: u.guestCount,
      capacity: null,
      headcount: 0,
      replyRate: 0,
      waitlisted: 0,
      escalations: 0,
      diets: [],
      minutesToReport: null,
      closeAt: null,
      errors: (u.errors as unknown[]).length,
    })),
  ];
  if (q.q) {
    const needle = q.q.trim().toLowerCase();
    cards = cards.filter(
      (c) => c.eventId.toLowerCase().includes(needle) || c.eventName.toLowerCase().includes(needle),
    );
  }
  if (q.status && q.status !== "ALL") cards = cards.filter((c) => c.status === q.status);
  if (q.from) cards = cards.filter((c) => c.at >= new Date(q.from!).toISOString());
  if (q.to)
    cards = cards.filter(
      (c) => c.at <= new Date(new Date(q.to!).getTime() + 86_400_000 - 1).toISOString(),
    );
  const sort = q.sort ?? "newest";
  cards.sort((a, b) => {
    if (sort === "oldest") return a.at.localeCompare(b.at);
    if (sort === "largest") return b.guests - a.guests || b.at.localeCompare(a.at);
    if (sort === "fullest") {
      const fa = a.capacity ? a.headcount / a.capacity : -1;
      const fb = b.capacity ? b.headcount / b.capacity : -1;
      return fb - fa || b.at.localeCompare(a.at);
    }
    return b.at.localeCompare(a.at);
  });
  const offset = q.offset ?? 0;
  const limit = Math.min(q.limit ?? 12, 50);
  return { items: cards.slice(offset, offset + limit), total: cards.length };
}

export type HistorySummary = {
  totalEvents: number;
  guestsHandled: number;
  emailsSent: number;
  seatsFilled: number;
  capacityOffered: number;
  avgReplyRate: number;
  vipEscalations: number;
  rejectedUploads: number;
};

export async function historySummary(db: Db): Promise<HistorySummary> {
  const runs = await db.select().from(events);
  const stats = await statsFor(db, runs);
  const [{ n: rejectedUploads }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(uploads)
    .where(eq(uploads.accepted, false));
  const [{ n: rejEmails }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(outbound)
    .where(and(sql`${outbound.runId} is null`, eq(outbound.status, "SENT")));
  let guestsHandled = 0;
  let emailsSent = rejEmails;
  let seatsFilled = 0;
  let capacityOffered = 0;
  let replySum = 0;
  let vipEscalations = 0;
  for (const r of runs) {
    const s = stats.get(r.runId)!;
    guestsHandled += s.guests;
    emailsSent += s.emails;
    vipEscalations += s.escalations;
    replySum += s.guests ? s.replied / s.guests : 0;
    if (r.status === "CLOSED") {
      seatsFilled += s.headcount;
      capacityOffered += r.capacity;
    }
  }
  return {
    totalEvents: runs.length,
    guestsHandled,
    emailsSent,
    seatsFilled,
    capacityOffered,
    avgReplyRate: runs.length ? replySum / runs.length : 0,
    vipEscalations,
    rejectedUploads,
  };
}

export type MaskedGuest = Omit<GuestRow, "email" | "emailNorm" | "replyToken"> & { email: string };

export function maskGuest(g: GuestRow): MaskedGuest {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { emailNorm, replyToken, ...rest } = g;
  return { ...rest, email: maskEmail(g.email) };
}

export async function eventDetail(db: Db, runId: string) {
  const [run] = await db.select().from(events).where(eq(events.runId, runId));
  if (!run) return null;
  const gs = await db
    .select()
    .from(guests)
    .where(eq(guests.runId, runId))
    .orderBy(asc(guests.rosterIndex));
  const out = await db
    .select()
    .from(outbound)
    .where(eq(outbound.runId, runId))
    .orderBy(asc(outbound.id));
  const inb = await db
    .select()
    .from(inbound)
    .where(eq(inbound.runId, runId))
    .orderBy(asc(inbound.receivedAt), asc(inbound.id));
  const cls = await db.select().from(classifications).where(eq(classifications.runId, runId));
  const nts = await db
    .select()
    .from(notices)
    .where(eq(notices.runId, runId))
    .orderBy(asc(notices.id));
  const aud = await db.select().from(audit).where(eq(audit.runId, runId)).orderBy(asc(audit.id));
  const stats = (await statsFor(db, [run])).get(runId)!;
  return {
    run: { ...run, hostEmail: maskEmail(run.hostEmail), leaseOwner: null },
    stats,
    guests: gs.map(maskGuest),
    outbound: out.map((o) => ({
      ...o,
      toAddr: maskEmail(o.toAddr),
      replyTo: null,
      body: maskText(o.body),
      html: null,
    })),
    inbound: inb.map((m) => ({
      id: m.id,
      guestId: m.guestId,
      fromAddr: maskEmail(m.fromAddr),
      receivedAt: m.receivedAt,
      subject: m.subject,
      text: maskText(m.cleanText ?? ""),
      kind: m.kind,
      processedAt: m.processedAt,
      classification: cls.find((c) => c.inboundId === m.id)?.output ?? null,
    })),
    notices: nts.map((n) => ({ ...n, body: maskText(n.body) })),
    audit: aud,
  };
}

export async function uploadDetail(db: Db, uploadId: string) {
  const [u] = await db.select().from(uploads).where(eq(uploads.id, uploadId));
  if (!u) return null;
  const out = await db.select().from(outbound).where(eq(outbound.uploadId, uploadId));
  const guestEmails = u.runId ? 0 : out.filter((o) => o.guestId !== "HOST").length;
  return {
    upload: { ...u, hostEmail: maskEmail(u.hostEmail), ipHash: null },
    guestEmails,
    hostEmails: out
      .filter((o) => o.guestId === "HOST")
      .map((o) => ({ subject: o.subject, body: maskText(o.body), sentAt: o.sentAt })),
  };
}

export type ReplayFrame = {
  at: string;
  kind: "email" | "reply" | "state" | "close";
  guestId: string | null;
  label: string;
  state?: string;
  seats?: number;
};

/** Timeline replay frames reconstructed from the audit log and mail logs. */
export async function replayFrames(db: Db, runId: string): Promise<ReplayFrame[]> {
  const aud = await db.select().from(audit).where(eq(audit.runId, runId)).orderBy(asc(audit.id));
  const out = await db
    .select()
    .from(outbound)
    .where(and(eq(outbound.runId, runId), eq(outbound.status, "SENT")))
    .orderBy(asc(outbound.id));
  const inb = await db.select().from(inbound).where(eq(inbound.runId, runId));
  const frames: ReplayFrame[] = [];
  for (const o of out)
    frames.push({
      at: o.sentAt!.toISOString(),
      kind: "email",
      guestId: o.guestId === "HOST" ? null : o.guestId,
      label: `${o.type}${o.guestId === "HOST" ? " to host" : ` to ${o.guestId}`}`,
    });
  for (const m of inb)
    frames.push({
      at: m.receivedAt.toISOString(),
      kind: "reply",
      guestId: m.guestId,
      label: `${m.kind === "REPLY" ? "Reply" : m.kind} from ${m.guestId ?? "unknown sender"}`,
    });
  for (const a of aud) {
    if (!a.guestId || !a.toState) continue;
    const d = a.data as { plusOnes?: number | null; final?: { seats: number } } | null;
    const seats = d?.final
      ? d.final.seats
      : a.toState === "ATTENDING_INTENT"
        ? 1 + (d?.plusOnes ?? 0)
        : 0;
    frames.push({
      at: a.at.toISOString(),
      kind: a.reason.startsWith("CLOSE") ? "close" : "state",
      guestId: a.guestId,
      label: a.reason,
      state: a.toState,
      seats,
    });
  }
  return frames.sort((x, y) => x.at.localeCompare(y.at));
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function historyCsv(db: Db): Promise<string> {
  const { items } = await listHistory(db, { limit: 50, offset: 0 });
  const all: HistoryCard[] = [...items];
  for (let off = 50; ; off += 50) {
    const page = await listHistory(db, { limit: 50, offset: off });
    if (!page.items.length) break;
    all.push(...page.items);
  }
  const head = [
    "kind",
    "id",
    "event_id",
    "event_name",
    "uploaded_at_utc",
    "status",
    "guests",
    "capacity",
    "headcount",
    "reply_rate",
    "waitlisted",
    "vip_escalations",
    "minutes_to_report",
    "errors",
  ];
  const rows = all.map((c) =>
    [
      c.kind,
      c.id,
      c.eventId,
      c.eventName,
      c.at,
      c.status,
      c.guests,
      c.capacity ?? "",
      c.headcount,
      c.replyRate.toFixed(3),
      c.waitlisted,
      c.escalations,
      c.minutesToReport ?? "",
      c.errors,
    ]
      .map(csvCell)
      .join(","),
  );
  return [head.join(","), ...rows].join("\n") + "\n";
}

/** F-29 audit export. */
export async function auditCsv(db: Db, runId: string): Promise<string> {
  const aud = await db.select().from(audit).where(eq(audit.runId, runId)).orderBy(asc(audit.id));
  const head = ["id", "at_utc", "guest_id", "from_state", "to_state", "reason", "inbound_id"];
  return (
    [
      head.join(","),
      ...aud.map((a) =>
        [a.id, a.at.toISOString(), a.guestId, a.fromState, a.toState, a.reason, a.inboundId]
          .map(csvCell)
          .join(","),
      ),
    ].join("\n") + "\n"
  );
}

/** F-07 report CSV rows (guest_id, name, status, count, diets). */
export async function reportCsvRows(db: Db, runId: string) {
  const gs = await db
    .select()
    .from(guests)
    .where(eq(guests.runId, runId))
    .orderBy(asc(guests.rosterIndex));
  return gs.map((g) => ({
    guestId: g.guestId,
    name: g.name,
    status: g.finalStatus ?? "",
    count: g.finalStatus === "ATTENDING" ? (g.seated ?? 0) : 0,
    diets:
      g.finalStatus === "ATTENDING"
        ? seatedPeopleOf(g.people, g.seated ?? 0)
            .map((p) => p.diet.join("+"))
            .join("; ")
        : "",
  }));
}
