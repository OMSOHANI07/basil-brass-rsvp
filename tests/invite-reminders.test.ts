import { afterEach, describe, expect, it } from "vitest";
import { Scenario, T0, att, unc } from "./helpers/harness";
import { FIXTURES } from "./helpers/fixtures";
import { defaultEvent, guestsN } from "./helpers/workbook";
import { formatIST } from "@/lib/time";

let s: Scenario;
afterEach(async () => s?.close());

async function basic(over: Parameters<typeof defaultEvent>[0] = {}, n = 5) {
  s = await Scenario.create();
  const r = await s.uploadSpec({ guests: guestsN(n), events: [defaultEvent(over)] });
  expect(r.ok).toBe(true);
  return r;
}

describe("Invitations (TC-I)", () => {
  it("TC-I01 every guest invited once; each subject starts [EV-T]", async () => {
    await basic();
    const out = await s.outbound();
    expect(out.map((o) => o.guestId)).toEqual(["G001", "G002", "G003", "G004", "G005"]);
    for (const o of out) {
      expect(o.type).toBe("INVITE");
      expect(o.subject).toBe("[EV-T] You're invited: Test Dinner - please RSVP");
    }
    await s.runUntil(91);
    await s.assertFamilyA();
  });

  it("TC-I02 invitation content: 3 questions, deadline in IST, opt-out line, no seat promise (E-D01)", async () => {
    await basic();
    const inv = (await s.outbound())[0];
    expect(inv.body).toContain("1. Are you coming?");
    expect(inv.body).toContain("2. Are you bringing anyone? If yes, how many people?");
    expect(inv.body).toContain("3. Any dietary requirements, for you or anyone you bring?");
    expect(inv.body).toContain("Tue 1 Dec 2026, 11:30 AM IST");
    expect(inv.body).toContain('reply "stop"');
    expect(inv.body).toContain("Just reply in your own words");
    expect(inv.body).toContain("Seats are limited and are confirmed when RSVPs close.");
    expect(inv.body).not.toMatch(/your seat is (confirmed|reserved)/i);
    expect(inv.html).toContain("Basil &amp; Brass");
  });

  it("TC-I03 first invite at 10:00 IST, window 90 -> close_at 11:30 IST (INV-05)", async () => {
    await basic();
    const e = await s.event();
    expect(e.t0!.getTime()).toBe(T0);
    expect(formatIST(e.closeAt!)).toBe("Tue 1 Dec 2026, 11:30 AM IST");
  });

  it("TC-I04 one recipient per email; no CC/BCC (OUT-02, OUT-08)", async () => {
    await basic();
    for (const m of s.transport.sent) {
      expect(typeof m.to).toBe("string");
      expect(m.to).not.toMatch(/[,;]/);
      expect(Object.keys(m)).not.toContain("cc");
      expect(Object.keys(m)).not.toContain("bcc");
    }
  });

  it("TC-I05 Reply-To token unique per guest; Message-ID stored; later emails thread on the invite", async () => {
    await basic();
    const replyTos = s.transport.sent.map((m) => m.replyTo);
    expect(new Set(replyTos).size).toBe(5);
    for (const r of replyTos) expect(r).toMatch(/^rsvp\+[0-9a-f]{8}\.g00\d\.[0-9a-f]{8}@bb\.test$/);
    const g = await s.guest("G001");
    expect(g.inviteMessageId).toBe(s.transport.sent[0].messageId);
    await s.runUntil(21);
    const rem = s.transport.sent.find(
      (m) => m.subject.includes("Reminder") && m.to === "g001@x.test",
    )!;
    expect(rem.inReplyTo).toBe(g.inviteMessageId);
    expect(rem.references).toEqual([g.inviteMessageId]);
  });

  it("TC-I06 transient send failure on G003's invite: retried; exactly 1 INVITE (X-40, OUT-06)", async () => {
    s = await Scenario.create();
    s.transport.failWhen((m) => m.to === "g003@x.test", "transient", 1);
    await s.uploadSpec({ guests: guestsN(5), events: [defaultEvent()] });
    expect((await s.outbound()).map((o) => o.guestId)).toEqual(["G001", "G002", "G004", "G005"]);
    await s.runUntil(2);
    const inv = (await s.outbound()).filter((o) => o.type === "INVITE");
    expect(inv.filter((o) => o.guestId === "G003")).toHaveLength(1);
    expect(s.transport.sent.filter((m) => m.to === "g003@x.test")).toHaveLength(1);
    await s.runUntil(91);
    await s.assertFamilyA();
  });
});

describe("Reminders (TC-R)", () => {
  it("TC-R01 two reminders then stop: INVITE T0, REMINDER T20, REMINDER T40; NO_REPLY", async () => {
    await basic({}, 1);
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    expect(await s.report()).toContain("G001 | NO_REPLY | 0");
    await s.assertFamilyA();
  });

  it("TC-R02 reply before reminder (yes at T10): no reminders", async () => {
    await basic({}, 1);
    await s.reply(10, "G001", "Yes I'll be there", att(0));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    await s.assertFamilyA();
  });

  it("TC-R03 reply between reminders (T30): exactly 1 reminder (T20)", async () => {
    await basic({}, 1);
    await s.reply(30, "G001", "Yes I'll be there", att(0));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@20"]);
    await s.assertFamilyA();
  });

  it("TC-R04 no reminder after close: gap 50, window 90 -> R1 at T50; R2 (T100) not sent", async () => {
    await basic({ gap: 50 }, 1);
    await s.runUntil(101);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@50"]);
    await s.assertFamilyA();
  });

  it("TC-R05 reminder due exactly at close (gap 90, window 90): no reminders (D-22)", async () => {
    await basic({ gap: 90 }, 1);
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    await s.assertFamilyA();
  });

  it("TC-R06 gap larger than window (120 vs 90): no reminders; warning at upload (X-25)", async () => {
    const r = await basic({ gap: 120 }, 1);
    expect(r.warnings.some((w) => w.code === "X-25" && /no reminders/.test(w.message))).toBe(true);
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    await s.assertFamilyA();
  });

  it("TC-R07 'maybe' at T5 stops reminders: CLARIFY, no reminders (REM-05, CLR-08)", async () => {
    await basic({}, 1);
    await s.reply(5, "G001", "maybe", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    await s.assertFamilyA();
  });

  it("TC-R08 out-of-office is not a reply: reminders at T20, T40 still sent; no auto-response (X-30, D-16)", async () => {
    await basic({}, 1);
    await s.reply(2, "G001", "I am out of the office until 5 Dec.", undefined, {
      headers: { "Auto-Submitted": "auto-replied" },
      subject: "Automatic reply: invitation",
    });
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    expect((await s.inboundRows())[0].kind).toBe("AUTO");
    expect(s.model.calls).toBe(0);
    await s.assertFamilyA();
  });

  it("TC-R09 race: reply received T19.99, tick at T20 -> no reminder (REM-06)", async () => {
    await basic({}, 1);
    await s.reply(19.99, "G001", "Yes I'll be there", att(0));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    await s.assertFamilyA();
  });

  it("TC-R10 late-sent reminder spacing: R1 delayed to T25 by an outage -> R2 at T45 (D-21)", async () => {
    await basic({}, 1);
    await s.runUntil(19);
    s.jump(25);
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@25", "REMINDER@45"]);
    await s.assertFamilyA();
  });

  it("TC-R11 restart mid-event: crash at T21 after R1, restart T22 -> R1 not resent; R2 at T40 (TIME-06)", async () => {
    await basic({}, 1);
    await s.runUntil(21);
    s.restart();
    s.jump(22);
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    await s.assertFamilyA();
  });

  it("TC-R12 blank gap uses default 15 (window 45): warning; R1 T15, R2 T30 (REM-08)", async () => {
    s = await Scenario.create();
    const r = await s.uploadSpec(FIXTURES.blank_gap);
    expect(
      r.ok && r.warnings.some((w) => w.code === "X-29" && w.message.includes("15 minutes")),
    ).toBe(true);
    expect((await s.event()).gapMin).toBe(15);
    await s.runUntil(46);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@15", "REMINDER@30"]);
    await s.assertFamilyA();
  });

  it("TC-R13 very short gap 3, window 45: accepted with spam warning; R1 T3, R2 T6 (REM-09)", async () => {
    s = await Scenario.create();
    const r = await s.uploadSpec(FIXTURES.short_gap);
    expect(r.ok && r.warnings.some((w) => w.code === "X-29" && /spammed/.test(w.message))).toBe(
      true,
    );
    await s.runUntil(46);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@3", "REMINDER@6"]);
    await s.assertFamilyA();
  });
});
