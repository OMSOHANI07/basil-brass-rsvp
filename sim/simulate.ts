/**
 * Family C simulator (spec 2.3, E-C01..E-C09). Generates synthetic events (40-120 guests, 10-25% VIP,
 * capacity 70-110% of expected attending seats), simulated guests with ground-truth intentions and response
 * behaviours, runs the full system with a fake clock and the fake transport, and compares every report with
 * ground truth computed independently. Gemini is replaced by gold labels (MockModel) for speed.
 */
import { FakeClock } from "../src/lib/clock";
import { loadConfig } from "../src/lib/config";
import type { Ctx } from "../src/lib/context";
import { handleUpload } from "../src/lib/engine/upload";
import { tick } from "../src/lib/engine/scheduler";
import { rebuildReport } from "../src/lib/engine/close";
import { checkAll, independentAllocation, parseReport } from "../src/lib/evals/hard";
import { MockModel, RuleWrappedClassifier } from "../src/lib/interpret/classifier";
import type { Classification } from "../src/lib/interpret/schema";
import { MemoryLogger } from "../src/lib/log";
import { FakeTransport, type IncomingMail } from "../src/lib/mail/transport";
import { createPgliteDb } from "../src/lib/store/pglite";
import { events, guests, outbound } from "../src/lib/store/schema";
import { and, eq } from "drizzle-orm";
import { buildWorkbook, type Cell } from "../tests/helpers/workbook";

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const BEHAVIOURS = [
  ["fast", 0.33],
  ["slow", 0.14],
  ["never", 0.11],
  ["decline", 0.08],
  ["maybe_then_yes", 0.08],
  ["maybe_then_silent", 0.05],
  ["changes_mind", 0.04],
  ["opt_out", 0.03],
  ["opt_out_with_yes", 0.02],
  ["ooo_only", 0.04],
  ["ooo_then_yes", 0.02],
  ["bounce", 0.02],
  ["other_address", 0.04],
] as const;
export type Behaviour = (typeof BEHAVIOURS)[number][0];

type SimGuest = {
  id: string;
  vip: boolean;
  behaviour: Behaviour;
  plusOnes: number;
  diets: string[][];
  replyAt: number | null;
};
type Planned = { at: number; mail: Omit<IncomingMail, "receivedAt">; cls?: Classification };

const DIETS = [
  "NONE",
  "NONE",
  "NONE",
  "NONE",
  "VEGETARIAN",
  "VEGETARIAN",
  "JAIN",
  "VEGAN",
  "EGGETARIAN",
  "HALAL",
  "GLUTEN_FREE",
  "NUT_ALLERGY",
  "DIABETIC",
];

function cls(
  intent: Classification["intent"],
  plusOnes: number | null,
  diets: string[][] = [],
  extra: Partial<Classification> = {},
): Classification {
  const people =
    intent === "ATTENDING" && plusOnes !== null
      ? Array.from({ length: plusOnes + 1 }, (_, i) => ({
          who: i ? `plus_one_${i}` : "guest",
          diet: diets[i] ?? ["NONE"],
        }))
      : [];
  return {
    intent,
    plus_ones: intent === "DECLINED" ? 0 : plusOnes,
    party_size_clear: plusOnes !== null,
    attendance_clear: intent === "ATTENDING" || intent === "DECLINED",
    people,
    opt_out: false,
    auto_reply: false,
    mentions_other_guests: false,
    question_for_host: null,
    suspicious_instructions: false,
    confidence: 0.95,
    evidence: "",
    ...extra,
  };
}

export type SimEvent = {
  index: number;
  eventId: string;
  capacity: number;
  windowMin: number;
  gapMin: number;
  guests: SimGuest[];
  plan: Planned[];
  truth: { report: Map<string, { status: string; count: number }>; headcount: number };
};

export function generateEvent(
  seed: number,
  index: number,
  opts: { guests?: number } = {},
): SimEvent {
  const r = rng(seed * 1000 + index);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const n = opts.guests ?? 40 + Math.floor(r() * 81);
  const vipShare = 0.1 + r() * 0.15;
  const windowMin = pick([60, 75, 90, 105, 120]);
  const gapMin = Math.floor(windowMin / 3);
  const eventId = `SIM-${seed}-${String(index).padStart(3, "0")}`;
  const gs: SimGuest[] = [];
  for (let i = 0; i < n; i++) {
    let x = r();
    let behaviour: Behaviour = "fast";
    for (const [b, p] of BEHAVIOURS) {
      if ((x -= p) <= 0) {
        behaviour = b;
        break;
      }
    }
    const plusOnes = pick([0, 0, 0, 1, 1, 1, 2, 3]);
    const diets = Array.from({ length: plusOnes + 1 }, () => [pick(DIETS)]);
    gs.push({
      id: `G${String(i + 1).padStart(3, "0")}`,
      vip: r() < vipShare,
      behaviour,
      plusOnes,
      diets,
      replyAt: null,
    });
  }
  // Plan inbound messages. Times are minutes after T0, always before close unless intended.
  const plan: Planned[] = [];
  const t = (lo: number, hi: number) => Math.round((lo + r() * (hi - lo)) * 100) / 100;
  const W = windowMin;
  const ref = (g: SimGuest, k: number) => ` [${eventId}/${g.id}/${k}]`;
  for (const g of gs) {
    const addr = `${g.id.toLowerCase()}@${eventId.toLowerCase()}.test`;
    const reply = (
      at: number,
      text: string,
      c: Classification | undefined,
      extra: Partial<Omit<IncomingMail, "receivedAt">> = {},
    ) =>
      plan.push({
        at,
        cls: c,
        mail: {
          messageId: `<${eventId}-${g.id}-${plan.length}@sim.test>`,
          from: addr,
          to: [`token:${g.id}`],
          subject: "Re: invitation",
          text,
          headers: {},
          ...extra,
        },
      });
    const yes = cls("ATTENDING", g.plusOnes, g.diets);
    switch (g.behaviour) {
      case "fast":
        reply((g.replyAt = t(0.5, gapMin - 1)), `Yes, party of ${g.plusOnes + 1}${ref(g, 1)}`, yes);
        break;
      case "slow":
      case "other_address":
        reply(
          (g.replyAt = t(gapMin + 0.5, W - 2)),
          `Count us in, ${g.plusOnes + 1} in total${ref(g, 1)}`,
          yes,
          g.behaviour === "other_address"
            ? { from: `assistant.${addr}`, to: ["someone@else.test"], inReplyTo: `invite:${g.id}` }
            : {},
        );
        break;
      case "decline":
        reply(t(0.5, W - 2), `Sorry, can't make it${ref(g, 1)}`, cls("DECLINED", 0));
        break;
      case "maybe_then_yes": {
        const a = t(0.5, W / 2);
        reply(a, `maybe, let me check${ref(g, 1)}`, cls("UNCLEAR", null));
        reply(
          (g.replyAt = t(a + 2, W - 2)),
          `Yes confirmed, ${g.plusOnes + 1} of us${ref(g, 2)}`,
          yes,
        );
        break;
      }
      case "maybe_then_silent":
        reply(t(0.5, W - 5), `not sure yet${ref(g, 1)}`, cls("UNCLEAR", null));
        break;
      case "changes_mind": {
        const a = t(0.5, W / 2);
        reply(a, `Yes, ${g.plusOnes + 1} of us${ref(g, 1)}`, yes);
        reply(t(a + 1, W - 2), `Sorry, plans changed, can't come${ref(g, 2)}`, cls("DECLINED", 0));
        break;
      }
      case "opt_out":
        reply(
          t(0.5, W - 2),
          `Please stop emailing me${ref(g, 1)}`,
          cls("UNCLEAR", null, [], { opt_out: true }),
        );
        break;
      case "opt_out_with_yes":
        reply(
          (g.replyAt = t(0.5, W - 2)),
          `Coming, ${g.plusOnes + 1} of us. Unsubscribe me please${ref(g, 1)}`,
          { ...yes, opt_out: true },
        );
        break;
      case "ooo_only":
        reply(t(0.2, 2), `I am out of the office${ref(g, 1)}`, undefined, {
          headers: { "auto-submitted": "auto-replied" },
        });
        break;
      case "ooo_then_yes":
        reply(t(0.2, 2), `I am out of the office${ref(g, 1)}`, undefined, {
          headers: { "auto-submitted": "auto-replied" },
        });
        reply(
          (g.replyAt = t(gapMin + 1, W - 2)),
          `Back now - yes, ${g.plusOnes + 1} of us${ref(g, 2)}`,
          yes,
        );
        break;
      case "bounce":
        plan.push({
          at: t(0.2, 1),
          mail: {
            messageId: `<${eventId}-${g.id}-dsn@sim.test>`,
            from: "MAILER-DAEMON@mx.test",
            to: ["rsvp@bb.test"],
            subject: "Undelivered Mail Returned to Sender",
            text: `Final-Recipient: rfc822; ${addr}\nStatus: 5.1.1`,
            headers: {},
          },
        });
        break;
      case "never":
        break;
    }
  }
  // Ground truth, computed independently of the engine: final intents per spec 3.3, then strict FCFS.
  const attending = gs.filter(
    (g) =>
      g.replyAt !== null &&
      [
        "fast",
        "slow",
        "other_address",
        "maybe_then_yes",
        "opt_out_with_yes",
        "ooo_then_yes",
      ].includes(g.behaviour),
  );
  const expectedSeats = attending.reduce((s, g) => s + 1 + g.plusOnes, 0);
  const capacity = Math.max(1, Math.round(expectedSeats * (0.7 + r() * 0.4)));
  const alloc = independentAllocation(
    attending.map((g) => ({
      id: g.id,
      vip: g.vip,
      t: g.replyAt!,
      row: gs.indexOf(g),
      size: 1 + g.plusOnes,
    })),
    capacity,
  );
  const report = new Map<string, { status: string; count: number }>();
  for (const g of gs) {
    const seats = alloc.get(g.id);
    if (seats !== undefined)
      report.set(
        g.id,
        seats > 0 ? { status: "ATTENDING", count: seats } : { status: "WAITLISTED", count: 0 },
      );
    else if (["never", "ooo_only", "bounce"].includes(g.behaviour))
      report.set(g.id, { status: "NO_REPLY", count: 0 });
    else report.set(g.id, { status: "DECLINED", count: 0 });
  }
  const headcount = [...report.values()].reduce((s, x) => s + x.count, 0);
  return {
    index,
    eventId,
    capacity,
    windowMin,
    gapMin,
    guests: gs,
    plan,
    truth: { report, headcount },
  };
}

export type SimResult = {
  eventId: string;
  guests: number;
  exact: boolean;
  reportHeadcount: number;
  truthHeadcount: number;
  overCount: boolean;
  absError: number;
  violations: string[];
  reportLatencySec: number;
  repliesAfterReminder: number;
  replies: number;
  humanActions: number;
  rebuiltMatches: boolean;
};

/** Runs many events concurrently on one database and one fake clock (also exercises X-76). */
export async function runSimulation(
  seed: number,
  count: number,
  opts: { guests?: number; stepMin?: number } = {},
): Promise<SimResult[]> {
  const { db, close } = await createPgliteDb();
  const T0 = Date.UTC(2026, 11, 1, 4, 30);
  const clock = new FakeClock(T0);
  const transport = new FakeTransport();
  const answers = new Map<string, Classification>();
  const config = loadConfig({ INBOUND_BATCH: 1000, SEND_BATCH: 1000 });
  const ctx: Ctx = {
    db,
    clock,
    transport,
    classifier: new RuleWrappedClassifier(
      new MockModel((text) => answers.get(text.trim()) ?? null),
      config,
      () => 0,
      async () => {},
    ),
    config,
    log: new MemoryLogger(),
  };
  const sims = Array.from({ length: count }, (_, i) => generateEvent(seed, i, opts));
  const runIds = new Map<string, string>();
  for (const sim of sims) {
    const rows: Cell[][] = sim.guests.map((g) => [
      g.id,
      `Guest ${g.id}`,
      `${g.id.toLowerCase()}@${sim.eventId.toLowerCase()}.test`,
      g.vip ? "Yes" : "No",
    ]);
    const bytes = await buildWorkbook({
      guests: rows,
      events: [
        [
          sim.eventId,
          `Sim dinner ${sim.index}`,
          sim.capacity,
          "host@sim.test",
          sim.gapMin,
          sim.windowMin,
        ],
      ],
    });
    const up = await handleUpload(ctx, { bytes, filename: `${sim.eventId}.xlsx` });
    if (!up.ok) throw new Error(`upload failed for ${sim.eventId}: ${up.errorLines.join("; ")}`);
    runIds.set(sim.eventId, up.runId);
  }
  // Resolve planned recipients to real reply-token addresses / invite Message-IDs.
  const queue: { at: number; mail: IncomingMail }[] = [];
  for (const sim of sims) {
    const runId = runIds.get(sim.eventId)!;
    const gs = await db.select().from(guests).where(eq(guests.runId, runId));
    const byId = new Map(gs.map((g) => [g.guestId, g]));
    for (const p of sim.plan) {
      if (p.cls) answers.set(p.mail.text.trim(), p.cls);
      const gid = p.mail.to[0]?.startsWith("token:")
        ? p.mail.to[0].slice(6)
        : (p.mail.inReplyTo?.slice(7) ?? null);
      const g = gid ? byId.get(gid) : undefined;
      const mail: IncomingMail = { ...p.mail, receivedAt: new Date(T0 + p.at * 60_000) };
      if (p.mail.to[0]?.startsWith("token:") && g) mail.to = [transport.replyAddress(g.replyToken)];
      if (p.mail.inReplyTo?.startsWith("invite:") && g)
        mail.inReplyTo = g.inviteMessageId ?? undefined;
      queue.push({ at: p.at, mail });
    }
  }
  queue.sort((a, b) => a.at - b.at);
  const step = opts.stepMin ?? 0.5;
  const maxWindow = Math.max(...sims.map((s) => s.windowMin));
  for (let t = 0; t <= maxWindow + 1; t = Math.round((t + step) * 1000) / 1000) {
    clock.set(T0 + t * 60_000);
    while (queue.length && queue[0].at <= t) transport.deliver(queue.shift()!.mail);
    await tick(ctx, "sim");
  }
  const results: SimResult[] = [];
  for (const sim of sims) {
    const runId = runIds.get(sim.eventId)!;
    const [run] = await db.select().from(events).where(eq(events.runId, runId));
    const out = await db
      .select()
      .from(outbound)
      .where(and(eq(outbound.runId, runId), eq(outbound.status, "SENT")));
    const rep = out.find((o) => o.type === "FINAL_REPORT");
    const parsed = rep ? parseReport(rep.body) : null;
    let exact = !!parsed;
    if (parsed)
      for (const l of parsed.lines) {
        const want = sim.truth.report.get(l.id)!;
        if (want.status !== l.st || want.count !== l.n) exact = false;
      }
    const reportHeadcount = parsed?.total ?? -1;
    const violations = (await checkAll(db, runId)).map((v) => `${v.id}: ${v.detail}`);
    const firstReminder = Math.min(
      ...out.filter((o) => o.type === "REMINDER").map((o) => o.sentAt!.getTime()),
      Infinity,
    );
    const replyTimes = sim.guests
      .filter((g) => g.replyAt !== null)
      .map((g) => T0 + g.replyAt! * 60_000);
    results.push({
      eventId: sim.eventId,
      guests: sim.guests.length,
      exact,
      reportHeadcount,
      truthHeadcount: sim.truth.headcount,
      overCount: reportHeadcount > sim.truth.headcount,
      absError: Math.abs(reportHeadcount - sim.truth.headcount),
      violations,
      reportLatencySec:
        rep && run.closeAt ? (rep.sentAt!.getTime() - run.closeAt.getTime()) / 1000 : Infinity,
      repliesAfterReminder: replyTimes.filter((x) => x >= firstReminder).length,
      replies: replyTimes.length,
      humanActions: 0,
      rebuiltMatches: rep ? (await rebuildReport(db, runId)) === rep.body : false,
    });
  }
  await close();
  return results;
}
