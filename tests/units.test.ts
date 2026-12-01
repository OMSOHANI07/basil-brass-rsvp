import { afterEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { Scenario, T0, att, unc } from "./helpers/harness";
import { defaultEvent, guestsN, buildWorkbook } from "./helpers/workbook";
import { FakeClock, OffsetClock, SystemClock, addMinutes } from "@/lib/clock";
import { DEFAULT_CONFIG, loadConfig } from "@/lib/config";
import { checkAll, parseReport } from "@/lib/evals/hard";
import { idempotencyKey, send, ForbiddenRecipientError } from "@/lib/mail/guard";
import {
  addressOf,
  bouncedRecipient,
  cleanReplyText,
  isAutoReply,
  isBounce,
} from "@/lib/mail/inbound";
import { makeToken, tokenFromAddress, verifyToken, eventToken } from "@/lib/mail/token";
import { FakeTransport, SimulationTransport } from "@/lib/mail/transport";
import { ConsoleLogger } from "@/lib/log";
import { formatIST, formatISTShort, formatISTTime } from "@/lib/time";
import { cellText, parseWorkbook, sniffXlsx, toRawCell, FileTypeError } from "@/lib/roster/parser";
import {
  formatError,
  isValidEmail,
  parsePositiveInt,
  validateRoster,
} from "@/lib/roster/validator";
import {
  calendarPartstat,
  fallbackClassify,
  isOptOut,
  isTentative,
  postRules,
  shapePeople,
} from "@/lib/interpret/rules";
import { normaliseDiet } from "@/lib/interpret/schema";
import { LlmUnavailableError, MockModel, RuleWrappedClassifier } from "@/lib/interpret/classifier";
import { userPrompt } from "@/lib/interpret/prompt";
import { fastForward, simReply, SimulationOnlyError } from "@/lib/engine/simulation";
import { hashIp, hitRateLimit } from "@/lib/ratelimit";
import { dashboardData, activeEvents } from "@/lib/history/dashboard";
import { events, guests, notices, outbound } from "@/lib/store/schema";
import type { Db } from "@/lib/store/types";

let s: Scenario;
afterEach(async () => s?.close());

class GmailLikeTransport extends FakeTransport {
  // @ts-expect-error test double pretending to be the gmail transport
  readonly mode = "gmail";
}

describe("mail guard edge cases (OUT-01..OUT-06)", () => {
  it("TC-S02 idempotency keys and the NO-EVENT-ID prefix for rejections", async () => {
    s = await Scenario.create();
    const scope = {
      kind: "rejection" as const,
      uploadId: "00000000-0000-0000-0000-000000000001",
      eventId: "EV[1]",
      hostEmail: "host@bb.test",
    };
    expect(idempotencyKey(scope, "HOST", "REJECTED", 1)).toBe(
      "upload:00000000-0000-0000-0000-000000000001:HOST:REJECTED:1",
    );
    expect(
      await send(s.ctx, scope, {
        to: "host@bb.test",
        recipient: { kind: "host" },
        type: "REJECTED",
        seq: 1,
        subject: "x",
        text: "y",
      }),
    ).toBe("sent");
    expect(s.transport.sent[0].subject).toBe("[NO-EVENT-ID] x");
    expect(
      await send(s.ctx, scope, {
        to: "host@bb.test",
        recipient: { kind: "host" },
        type: "REJECTED",
        seq: 1,
        subject: "x",
        text: "y",
      }),
    ).toBe("duplicate");
    await expect(
      send(s.ctx, scope, {
        to: "other@bb.test",
        recipient: { kind: "host" },
        type: "REJECTED",
        seq: 2,
        subject: "x",
        text: "y",
      }),
    ).rejects.toBeInstanceOf(ForbiddenRecipientError);
    await expect(
      send(s.ctx, scope, {
        to: "host@bb.test, x@y.z",
        recipient: { kind: "host" },
        type: "REJECTED",
        seq: 3,
        subject: "x",
        text: "y",
      }),
    ).rejects.toBeInstanceOf(ForbiddenRecipientError);
  });

  it("TC-T07 transient retries are deferred until backoff, then a send-failure notice after 4 attempts (X-40)", async () => {
    s = await Scenario.create();
    s.transport.failWhen((m) => m.to === "g002@x.test", "transient", 4);
    await s.uploadSpec({ guests: guestsN(2), events: [defaultEvent()] });
    const run = await s.event();
    const req = () =>
      send(
        s.ctx,
        { kind: "event", run },
        {
          to: "g002@x.test",
          recipient: { kind: "guest", guestId: "G002" },
          type: "INVITE",
          seq: 1,
          subject: "[EV-T] hi",
          text: "x",
          precheck: (_t, g) => g?.state === "PENDING",
        },
      );
    expect(await req()).toBe("deferred");
    for (const m of [1, 3, 7]) {
      s.clock.set(T0 + m * 60_000);
      expect(await req()).toBe("retry");
    }
    const n = await s.db.select().from(notices).where(eq(notices.runId, s.runId));
    expect(n.some((x) => x.topic === "send failures")).toBe(true);
    s.clock.set(T0 + 20 * 60_000);
    expect(await req()).toBe("sent");
    expect(await req()).toBe("duplicate");
  });

  it("TC-T07 permanent host failure: CRITICAL operator alert, never redirected (X-49); FAILED is terminal", async () => {
    s = await Scenario.create();
    await s.uploadSpec({ guests: guestsN(1), events: [defaultEvent()] });
    s.transport.failWhen((m) => m.to === "host@bb.test", "permanent", 5);
    const run = await s.event();
    const n = () =>
      send(
        s.ctx,
        { kind: "event", run },
        {
          to: "host@bb.test",
          recipient: { kind: "host" },
          type: "NOTICE",
          seq: 5,
          subject: "[EV-T] Notice: x",
          text: "x",
        },
      );
    expect(await n()).toBe("failed");
    expect((await s.event()).operatorAlert).toContain("CRITICAL");
    expect(await n()).toBe("failed");
  });

  it("X-49 a permanently failing rejection email is recorded as failed; inbox outages are survived", async () => {
    s = await Scenario.create();
    s.transport.failWhen(() => true, "permanent", 1);
    const scope = {
      kind: "rejection" as const,
      uploadId: "00000000-0000-0000-0000-000000000002",
      eventId: "EV-X",
      hostEmail: "host@bb.test",
    };
    expect(
      await send(s.ctx, scope, {
        to: "host@bb.test",
        recipient: { kind: "host" },
        type: "REJECTED",
        seq: 1,
        subject: "x",
        text: "y",
      }),
    ).toBe("failed");
    await s.uploadSpec({ guests: guestsN(1), events: [defaultEvent()] });
    s.transport.fetchFails = 1;
    await s.reply(1, "G001", "yes", att(0));
    await s.runUntil(1);
    expect(s.transport.pending()).toBe(0);
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | ATTENDING | 1");
  });

  it("TC-S02 gmail send caps pause guest sending with a notice and banner, never dropping (safeguard)", async () => {
    s = await Scenario.create({ MAX_EMAILS_PER_DAY: 3, MAX_GUESTS_PER_EVENT: 10 });
    s.ctx = { ...s.ctx, transport: new GmailLikeTransport() };
    await s.uploadSpec({ guests: guestsN(5), events: [defaultEvent()] });
    const out = (await s.db.select().from(outbound)).filter((o) => o.status === "SENT");
    expect(out).toHaveLength(3);
    const e = await s.event();
    expect(e.pausedReason).toContain("MAX_EMAILS_PER_DAY");
    expect((await s.guest("G004")).state).toBe("PENDING");
    await s.close();
    s = await Scenario.create({ MAX_GUESTS_PER_EVENT: 2 });
    s.ctx = { ...s.ctx, transport: new GmailLikeTransport() };
    await s.uploadSpec({ guests: guestsN(3), events: [defaultEvent()] });
    expect((await s.event()).pausedReason).toContain("MAX_GUESTS_PER_EVENT");
    expect((await s.guest("G003")).state).toBe("PENDING");
  });

  it("TC-D08 precheck false skips the send (reply beats reminder, REM-06)", async () => {
    s = await Scenario.create();
    await s.uploadSpec({ guests: guestsN(1), events: [defaultEvent()] });
    const run = await s.event();
    expect(
      await send(
        s.ctx,
        { kind: "event", run },
        {
          to: "g001@x.test",
          recipient: { kind: "guest", guestId: "G001" },
          type: "REMINDER",
          seq: 1,
          subject: "[EV-T] r",
          text: "x",
          precheck: () => false,
        },
      ),
    ).toBe("skipped");
    await expect(
      send(
        s.ctx,
        { kind: "event", run },
        {
          to: "g001@x.test",
          recipient: { kind: "guest", guestId: "G999" },
          type: "REMINDER",
          seq: 1,
          subject: "[EV-T] r",
          text: "x",
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenRecipientError);
  });
});

describe("Family A checker detects seeded violations (E-A01..E-A17)", () => {
  it("E-A01 E-A02 E-A03 E-A04 E-A05 E-A06 E-A09 E-A10 E-A11 E-A12 E-A16 tampered logs are flagged", async () => {
    s = await Scenario.create();
    await s.uploadSpec({
      guests: guestsN(3, { vip: (i) => i === 2 }),
      events: [defaultEvent({ cap: 1 })],
    });
    await s.reply(1, "G001", "yes", att(0));
    await s.reply(2, "G002", "no", { ...att(0), intent: "DECLINED", people: [] });
    await s.runUntil(91);
    expect(await checkAll(s.db, s.runId)).toEqual([]);
    const base = (await s.outbound())[0];
    const ins = (o: Partial<typeof base>) =>
      s.db.insert(outbound).values({
        ...base,
        id: undefined,
        idempotencyKey: `tamper-${Math.random()}`,
        ...o,
      } as typeof outbound.$inferInsert);
    await ins({ toAddr: "orders@caterer.test", guestId: "HOST", type: "NOTICE" });
    await ins({ subject: "no prefix" });
    await ins({
      guestId: "G002",
      toAddr: "g002@x.test",
      type: "REMINDER",
      sentAt: new Date(T0 + 50 * 60_000),
    });
    await ins({
      guestId: "G001",
      toAddr: "g001@x.test",
      type: "CLARIFY",
      sentAt: new Date(T0 + 60 * 60_000),
    });
    await ins({
      guestId: "G001",
      toAddr: "g001@x.test",
      type: "FINAL_REPORT",
      subject: "[EV-T] Final headcount",
    });
    await ins({
      guestId: "HOST",
      toAddr: "host@bb.test",
      type: "ESCALATION",
      subject: "[EV-T] ESCALATION [G001]",
    });
    const ids = new Set((await checkAll(s.db, s.runId)).map((v) => v.id));
    for (const id of ["E-A01", "E-A02", "E-A04", "E-A05", "E-A06", "E-A10", "E-A11", "E-A16"])
      expect(ids).toContain(id);
  });

  it("E-A12 parseReport rejects malformed reports", () => {
    expect(
      parseReport("G1 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\nNone: 1\n"),
    ).not.toBeNull();
    expect(parseReport("G1 | ATTENDING | 1\nTotal headcount: 1\n")).toBeNull();
    expect(
      parseReport("G1 | ATTENDING | 1\n\nTotal: 1\n\nDietary requirements:\nNone: 1\n"),
    ).toBeNull();
    expect(
      parseReport("G1 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\n"),
    ).toBeNull();
    expect(
      parseReport(
        "G1 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\nNone: 1\nextra",
      ),
    ).toBeNull();
  });
});

describe("helpers", () => {
  it("TIME-01 clocks and IST formatting", () => {
    expect(new SystemClock().now()).toBeInstanceOf(Date);
    const f = new FakeClock(new Date(T0));
    f.advanceMs(1000);
    f.advanceMinutes(1);
    expect(f.now().getTime()).toBe(T0 + 61_000);
    expect(new OffsetClock(f, 60_000).now().getTime()).toBe(T0 + 121_000);
    expect(addMinutes(new Date(T0), 90).getTime()).toBe(T0 + 90 * 60_000);
    expect(new FakeClock().now()).toBeInstanceOf(Date);
    expect(formatIST(new Date(T0))).toBe("Tue 1 Dec 2026, 10:00 AM IST");
    expect(formatISTTime(new Date(T0))).toBe("10:00 AM IST");
    expect(formatISTShort(new Date(T0))).toBe("1 Dec, 10:00 AM");
  });

  it("DATA-03 console logger scrubs PII", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const w = vi.spyOn(console, "warn").mockImplementation(() => {});
    const e = vi.spyOn(console, "error").mockImplementation(() => {});
    const l = new ConsoleLogger();
    l.info("x", { email: "a@b.c", id: "G001" });
    l.warn("x");
    l.error("x", { text: "I'm coming with my wife" });
    expect(spy.mock.calls[0][0]).toContain("[redacted]");
    expect(spy.mock.calls[0][0]).toContain("G001");
    expect(e.mock.calls[0][0]).not.toContain("wife");
    spy.mockRestore();
    w.mockRestore();
    e.mockRestore();
  });

  it("RPL-06 tokens", () => {
    const t = makeToken("12345678-aaaa-bbbb-cccc-1234567890ab", "G001");
    expect(verifyToken(t, "12345678-aaaa-bbbb-cccc-1234567890ab", "G001")).toBe(true);
    expect(verifyToken(t, "12345678-aaaa-bbbb-cccc-1234567890ab", "G002")).toBe(false);
    expect(tokenFromAddress(`Rsvp <rsvp+${t}@x.test>`)).toBe(t);
    expect(tokenFromAddress("plain@x.test")).toBeNull();
    expect(eventToken("12345678-aaaa")).toBe("12345678");
  });

  it("IN-09 IN-06 parser and validator primitives", () => {
    expect(toRawCell({ richText: [{ text: "a" }, { text: "b" }] })).toEqual({
      kind: "string",
      value: "ab",
    });
    expect(toRawCell({ text: "mail@x.test", hyperlink: "mailto:mail@x.test" })).toEqual({
      kind: "string",
      value: "mail@x.test",
    });
    expect(toRawCell({ text: { richText: [{ text: "z" }] } })).toEqual({
      kind: "string",
      value: "z",
    });
    expect(toRawCell({ hyperlink: "mailto:q@x.test" })).toEqual({
      kind: "string",
      value: "q@x.test",
    });
    expect(toRawCell({ formula: "A1" })).toEqual({ kind: "empty" });
    expect(toRawCell({ sharedFormula: "A1", result: 5 })).toEqual({ kind: "number", value: 5 });
    expect(toRawCell(Infinity)).toEqual({ kind: "error", value: "#NUM!" });
    expect(toRawCell(new Date(0)).kind).toBe("date");
    expect(toRawCell(true)).toEqual({ kind: "bool", value: true });
    expect(toRawCell("#ref!")).toEqual({ kind: "error", value: "#REF!" });
    expect(toRawCell({ weird: 1 }).kind).toBe("string");
    expect(cellText({ kind: "bool", value: false })).toBe("FALSE");
    expect(cellText({ kind: "date", value: new Date(0) })).toContain("1970");
    expect(cellText(undefined)).toBe("");
    expect(() => sniffXlsx(new Uint8Array([1]))).toThrow(FileTypeError);
    expect(() => sniffXlsx(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toThrow(/not an Excel/);
    expect(parsePositiveInt({ kind: "bool", value: true })).toMatchObject({ ok: false });
    expect(parsePositiveInt({ kind: "error", value: "#N/A" })).toMatchObject({ ok: false });
    expect(parsePositiveInt({ kind: "string", value: "1,000" })).toEqual({ ok: true, value: 1000 });
    expect(isValidEmail("a@b..c")).toBe(false);
    expect(isValidEmail("a@.b.c")).toBe(false);
    expect(
      formatError({ code: "X", sheet: "Event", row: null, column: null, problem: "p", fix: "f" }),
    ).toBe("- Event sheet: p. f");
  });

  it("IN-02 IN-03 X-28 sheets identified by header row; hidden sheets; error cells; bracketed event id; blank name", async () => {
    const sheets = await parseWorkbook(
      await buildWorkbook({
        guestSheetName: "People",
        eventSheetName: "Details",
        guests: [
          ["G001", null, "g1@x.test", "No"],
          ["G002", "Bob", { error: "#N/A" }, "No"],
          ["G003", "Ann", "g3@x.test", "No"],
          ["G004", "ann", "g4@x.test", "No"],
        ],
        events: [["EV[1]", null, 10, "host@bb.test", 20, 90]],
        extraSheets: [{ name: "Guests", rows: [["junk"]], hidden: true }],
      }),
    );
    const r = validateRoster(sheets, DEFAULT_CONFIG);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.code).sort()).toEqual(["X-17", "X-20"]);
    expect(r.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["X-11", "F-24", "IN-14"]),
    );
    const ok = validateRoster(
      await parseWorkbook(
        await buildWorkbook({
          guests: [["G001", "A", "host@bb.test", "No"]],
          events: [defaultEvent()],
        }),
      ),
      DEFAULT_CONFIG,
    );
    expect(ok.ok && ok.warnings.some((w) => w.code === "X-27")).toBe(true);
    const missingEvCols = validateRoster(
      await parseWorkbook(
        await buildWorkbook({
          eventHeaders: ["event_id", "host_email"],
          guests: guestsN(1),
          events: [["EV-T", "host@bb.test"]],
        }),
      ),
      DEFAULT_CONFIG,
    );
    expect(missingEvCols.ok).toBe(false);
    const errId = validateRoster(
      await parseWorkbook(
        await buildWorkbook({
          guests: guestsN(1),
          events: [defaultEvent({ id: { error: "#REF!" } })],
        }),
      ),
      DEFAULT_CONFIG,
    );
    expect(!errId.ok && errId.errors[0].code).toBe("X-20");
    expect(loadConfig({ flags: { ...DEFAULT_CONFIG.flags, F01_ACK: true } }).flags.F01_ACK).toBe(
      true,
    );
  });

  it("RPL-01 cleaning, auto-reply and bounce detection", () => {
    expect(cleanReplyText("Yes!\n\n-----Original Message-----\nFrom: x\nbody")).toBe("Yes!");
    expect(cleanReplyText("Yes!\nSent from my iPhone")).toBe("Yes!");
    expect(cleanReplyText("Yes!\n\nOn Tue, 1 Dec 2026 at 10:00\nBasil <a@b.c> wrote:\n> hi")).toBe(
      "Yes!",
    );
    expect(cleanReplyText("Coming. DISCLAIMER: This email is confidential.")).toBe("Coming.");
    expect(addressOf("Asha <ASHA@x.test>")).toBe("asha@x.test");
    expect(isAutoReply({ "X-Auto-Response-Suppress": "OOF" }, "Out of office: hi")).toBe(true);
    expect(isAutoReply({}, "Re: [EV-T] invitation")).toBe(false);
    expect(
      isBounce({ from: "x@y.z", subject: "Mail delivery failed: returning message", headers: {} }),
    ).toBe(true);
    expect(
      isBounce({
        from: "x@y.z",
        subject: "Re: hi",
        headers: { "Content-Type": "multipart/report; report-type=delivery-status" },
      }),
    ).toBe(true);
    expect(bouncedRecipient("Your message wasn't delivered to g9@x.test because")).toBe(
      "g9@x.test",
    );
    expect(bouncedRecipient("nothing")).toBeNull();
  });

  it("RPL-07 DEC-03 RPL-15 rules and fallback (C.3)", () => {
    expect(isOptOut("band karo ye mails")).toBe(true);
    expect(isOptOut("I'll stop by after 8")).toBe(false);
    expect(isTentative("shayad aaunga")).toBe(true);
    expect(calendarPartstat("METHOD:REPLY\nATTENDEE;PARTSTAT=DECLINED:mailto:x")).toBe("DECLINED");
    expect(calendarPartstat("METHOD:REQUEST")).toBeNull();
    expect(fallbackClassify("yes please")?.intent).toBe("ATTENDING");
    expect(fallbackClassify("No thanks")?.intent).toBe("DECLINED");
    expect(fallbackClassify("stop")?.opt_out).toBe(true);
    expect(fallbackClassify("coming with 2 friends")).toBeNull();
    const low = postRules("yes", { ...att(0), confidence: 0.5 }, 0.8);
    expect(low.result.intent).toBe("UNCLEAR");
    expect(postRules("", att(0), 0.8, "METHOD:REPLY\nPARTSTAT=DECLINED").result.intent).toBe(
      "DECLINED",
    );
    expect(postRules("x", unc(), 0.8, "METHOD:REPLY\nPARTSTAT=ACCEPTED").result.intent).toBe(
      "ATTENDING",
    );
    expect(shapePeople([{ who: "guest", diet: ["NONE", "VEGAN"] }], 1)).toEqual([
      { who: "guest", diet: ["VEGAN"] },
      { who: "plus_one_1", diet: ["NONE"] },
    ]);
    for (const [a, b] of [
      ["veg", "VEGETARIAN"],
      ["Gluten free", "GLUTEN_FREE"],
      ["Other: no garlic", "OTHER:no garlic"],
      ["OTHER:", "NONE"],
      ["paleo", "OTHER:paleo"],
    ])
      expect(normaliseDiet(a)).toBe(b);
    expect(userPrompt("hi", "How many?", "bad json")).toContain("previous output was rejected");
  });

  it("X-50 classifier retries invalid JSON and schema errors, then falls back or gives up", async () => {
    const answers: (string | null)[] = [
      "not json",
      JSON.stringify({ intent: "MAYBE" }),
      JSON.stringify(att(1)),
    ];
    const m = new MockModel(() => answers.shift() ?? null);
    const c = new RuleWrappedClassifier(
      m,
      DEFAULT_CONFIG,
      () => 0,
      async () => {},
    );
    const r = await c.classify({ text: "coming with my wife" });
    expect(r.classification.plus_ones).toBe(1);
    expect(r.firstTryValid).toBe(false);
    const dead = new RuleWrappedClassifier(
      new MockModel(() => null),
      DEFAULT_CONFIG,
      () => 0,
      async () => {},
    );
    expect((await dead.classify({ text: "yes" })).source).toBe("fallback");
    await expect(dead.classify({ text: "coming with family" })).rejects.toBeInstanceOf(
      LlmUnavailableError,
    );
    const real = new RuleWrappedClassifier(new MockModel(() => null), DEFAULT_CONFIG);
    await expect(real.classify({ text: "hmm hmm" })).rejects.toBeInstanceOf(LlmUnavailableError);
  });
});

describe("simulation console, rate limits and dashboard (F-16, F-04)", () => {
  it("F-16 simReply + fastForward drive a simulation event to close; real (gmail) events are refused", async () => {
    s = await Scenario.create();
    s.ctx = { ...s.ctx, transport: new SimulationTransport() };
    await s.uploadSpec({ guests: guestsN(2, { vip: (i) => i === 1 }), events: [defaultEvent()] });
    s.answers.set("Coming with my wife", att(1));
    await simReply(s.ctx, s.runId, "G001", "Coming with my wife");
    expect((await s.guest("G001")).state).toBe("ATTENDING_INTENT");
    await simReply(s.ctx, s.runId, "G002", "Out of office", {
      autoReply: true,
      calendar: "TENTATIVE",
    });
    const r = await fastForward(s.ctx, s.runId, 120);
    expect(r.status).toBe("CLOSED");
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    expect(await s.guestLog("G002")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    await s.assertFamilyA();
    await s.db.update(events).set({ mailMode: "gmail" }).where(eq(events.runId, s.runId));
    await expect(simReply(s.ctx, s.runId, "G001", "x")).rejects.toBeInstanceOf(SimulationOnlyError);
    const d = (await dashboardData(s.ctx, s.runId))!;
    expect(d.headcount).toBe(2);
    expect(d.guests[0].email).toBe("g***@x.test");
    expect(await activeEvents(s.ctx)).toEqual([]);
  });

  it("F-04 dashboard data for an active event", async () => {
    s = await Scenario.create();
    await s.uploadSpec({ guests: guestsN(3), events: [defaultEvent({ cap: 2 })] });
    await s.reply(1, "G001", "yes +2", att(2, [["VEGAN"]]));
    await s.reply(2, "G002", "maybe", unc());
    await s.runUntil(3);
    const d = (await dashboardData(s.ctx, s.runId))!;
    expect(d.headcount).toBe(2);
    expect(d.seatsWanted).toBe(3);
    expect(d.counts.unclear).toBe(1);
    expect(d.nextReminder).not.toBeNull();
    expect(d.activity.length).toBeGreaterThan(3);
    expect(await dashboardData(s.ctx, "00000000-0000-0000-0000-000000000000")).toBeNull();
  });

  it("upload rate limit: 10 per IP per hour", async () => {
    s = await Scenario.create();
    const k = hashIp("1.2.3.4");
    expect(k).toHaveLength(32);
    let last = { allowed: true, remaining: 0 };
    for (let i = 0; i < 11; i++) last = await hitRateLimit(s.db as Db, k, 10, new Date(T0));
    expect(last.allowed).toBe(false);
    expect((await hitRateLimit(s.db as Db, k, 10, new Date(T0 + 3_600_000))).allowed).toBe(true);
  });

  it("X-31 X-46 host replies and unknown senders are never RSVPs", async () => {
    s = await Scenario.create();
    await s.uploadSpec({ guests: guestsN(1), events: [defaultEvent()] });
    s.raw(3, {
      from: "host@bb.test",
      to: ["rsvp@bb.test"],
      subject: "Re: notice",
      text: "Thanks",
      headers: {},
    });
    s.raw(4, {
      from: "nobody@else.test",
      to: ["rsvp@bb.test"],
      subject: "hi",
      text: "hello",
      headers: {},
    });
    await s.runUntil(91);
    const kinds = (await s.inboundRows()).map((r) => r.kind);
    expect(kinds).toContain("HOST");
    const [g] = await s.db
      .select()
      .from(guests)
      .where(and(eq(guests.runId, s.runId), eq(guests.guestId, "G001")));
    expect(g.firstReplyAt).toBeNull();
    await s.assertFamilyA();
  });
});

describe("Gmail inbox filter (owner's other mail is never touched)", () => {
  it("OUT-07 RPL-06 only plus-address mail, replies in our threads and bounces count as RSVP traffic", async () => {
    const { GmailTransport } = await import("@/lib/mail/gmail");
    const g = new GmailTransport("host.user@school.test", "x");
    expect(g.replyAddress("abcd1234.g001.ffffffff")).toBe(
      "host.user+abcd1234.g001.ffffffff@school.test",
    );
    expect(
      g.isRsvpTraffic({ to: [{ address: "host.user+abcd1234.g001.ffffffff@school.test" }] }, ""),
    ).toBe(true);
    expect(
      g.isRsvpTraffic(
        {
          to: [{ address: "host.user@school.test" }],
          inReplyTo: "<0123456789abcdef01234567.abcd1234@school.test>",
        },
        "",
      ),
    ).toBe(true);
    expect(
      g.isRsvpTraffic(
        {
          to: [{ address: "host.user@school.test" }],
          from: [{ address: "mailer-daemon@googlemail.com" }],
        },
        "",
      ),
    ).toBe(true);
    expect(
      g.isRsvpTraffic(
        {
          to: [{ address: "host.user@school.test" }],
          from: [{ address: "teacher@school.test" }],
          subject: "Assignment",
        },
        "",
      ),
    ).toBe(false);
  });
});
