import { afterEach, describe, expect, it } from "vitest";
import { Scenario, T0, att, dec, nar, unc } from "./helpers/harness";
import { defaultEvent, guestsN } from "./helpers/workbook";
import { send } from "@/lib/mail/guard";
import { reminderEmail } from "@/lib/mail/templates";

let s: Scenario;
afterEach(async () => s?.close());

async function basic(
  n = 3,
  vip: (i: number) => boolean = () => false,
  over: Parameters<typeof defaultEvent>[0] = {},
) {
  s = await Scenario.create();
  const r = await s.uploadSpec({ guests: guestsN(n, { vip }), events: [defaultEvent(over)] });
  expect(r.ok).toBe(true);
}

describe("Clarification (TC-C)", () => {
  it("TC-C01 maybe then yes: CLARIFY within 1 minute; ATTENDING 2; reply_time T25 (CLR-01, D-10)", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.reply(25, "G001", "yes with wife", att(1));
    await s.runUntil(91);
    const log = await s.guestLog("G001");
    expect(log).toEqual(["INVITE@0", "CLARIFY@5"]);
    const g = await s.guest("G001");
    expect(g.replyTime!.getTime()).toBe(T0 + 25 * 60_000);
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    await s.assertFamilyA();
  });

  it("TC-C01 extra: clarification is sent on the next 30 s tick when the reply lands between ticks", async () => {
    await basic(1);
    await s.reply(5.2, "G001", "maybe", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5.5"]);
    await s.assertFamilyA();
  });

  it("TC-C02 maybe then no: DECLINED; no further emails (CLR-04)", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.reply(25, "G001", "no", dec());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    await s.assertFamilyA();
  });

  it("TC-C03 maybe then still maybe: one CLARIFY; no reminders; DECLINED; host notice quotes 'still not sure'", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.reply(25, "G001", "still not sure", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    const n = (await s.noticeEmails()).filter(
      (o) => o.subject === "[EV-T] Notice: guests still unclear after follow-up",
    );
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('G001 Guest 1 (not VIP): "still not sure"');
    await s.assertFamilyA();
  });

  it("TC-C04 maybe then silence: one CLARIFY; no reminders; DECLINED; listed in the still-unclear notice", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect(
      (await s.noticeEmails()).some(
        (o) =>
          o.subject.endsWith("guests still unclear after follow-up") && o.body.includes('"maybe"'),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-C05 two unclear then clear: one CLARIFY; final ATTENDING, reply_time T60 (CLR-10)", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.reply(25, "G001", "unsure", unc());
    await s.reply(60, "G001", "yes", att(0));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect((await s.guest("G001")).replyTime!.getTime()).toBe(T0 + 60 * 60_000);
    expect(await s.report()).toContain("G001 | ATTENDING | 1");
    await s.assertFamilyA();
  });

  it("TC-C06 unclear party size stays unclear: one CLARIFY; ATTENDING count 1 (D-04, CLR-06)", async () => {
    await basic(1);
    await s.reply(5, "G001", "coming with family", att(null));
    await s.reply(25, "G001", "a few of us", att(null));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect(await s.report()).toContain("G001 | ATTENDING | 1");
    await s.assertFamilyA();
  });

  it("TC-C07 unclear too late ('maybe' at T89.9, close T90): no CLARIFY; DECLINED (CLR-09)", async () => {
    await basic(1);
    await s.reply(89.9, "G001", "maybe", unc());
    await s.runUntil(91);
    expect((await s.guestLog("G001")).filter((x) => x.startsWith("CLARIFY"))).toEqual([]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    await s.assertFamilyA();
  });

  it("TC-C08 clarification content for unclear party size: 'how many people in total, including you' + deadline (CLR-03, E-D03)", async () => {
    await basic(1);
    await s.reply(5, "G001", "coming with family", att(null));
    await s.runUntil(6);
    const cl = (await s.outbound()).find((o) => o.type === "CLARIFY")!;
    expect(cl.subject).toBe("[EV-T] Quick question about your RSVP");
    expect(cl.body.toLowerCase()).toContain("how many people in total, including you?");
    expect(cl.body).not.toContain("yes or no");
    expect(cl.body).toContain("Please reply by Tue 1 Dec 2026, 11:30 AM IST");
  });

  it("TC-C09 VIP maybe then silence: DECLINED; NO ESCALATION (VIP-05)", async () => {
    await basic(2, (i) => i === 0);
    await s.reply(5, "G001", "maybe", unc());
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect((await s.outbound()).filter((o) => o.type === "ESCALATION")).toEqual([]);
    await s.assertFamilyA();
  });

  it("TC-C10 LLM failure is not unclear: message reprocessed next tick; clarification budget untouched (X-50)", async () => {
    await basic(1);
    s.model.down = 3; // all attempts of one classification fail
    await s.reply(5, "G001", "Count me in with my partner", att(1));
    await s.runUntil(5);
    let g = await s.guest("G001");
    expect(g.clarificationSent).toBe(false);
    expect(g.state).toBe("INVITED");
    await s.runUntil(91);
    g = await s.guest("G001");
    expect(g.clarificationSent).toBe(false);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    await s.assertFamilyA();
  });

  it("TC-C10 extra: LLM still down at close -> DECLINED + host notice for manual check; trivial answers use the rule fallback", async () => {
    await basic(2);
    s.model.down = 10_000;
    await s.reply(5, "G001", "Count me in with my partner", att(1));
    await s.reply(6, "G002", "yes", att(0));
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect(await s.report()).toContain("G002 | ATTENDING | 1");
    expect(
      (await s.noticeEmails()).some(
        (n) => n.subject.endsWith("replies we could not read") && n.body.includes("G001"),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-C11 still-unclear host notice: G002 and VIP G005 listed with VIP flag and exact words; no ESCALATION for G005", async () => {
    await basic(5, (i) => i === 4);
    await s.reply(5, "G002", "maybe", unc());
    await s.reply(20, "G002", "still checking with my team", unc());
    await s.reply(6, "G005", "let me check", unc());
    await s.runUntil(91);
    const n = (await s.noticeEmails()).filter(
      (o) => o.subject === "[EV-T] Notice: guests still unclear after follow-up",
    );
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('G002 Guest 2 (not VIP): "still checking with my team"');
    expect(n[0].body).toContain('G005 Guest 5 (VIP): "let me check"');
    expect((await s.outbound()).some((o) => o.subject.includes("ESCALATION [G005]"))).toBe(false);
    await s.assertFamilyA();
  });

  it("TC-C12 no extra follow-ups: still-unclear guest at T30 gets no further email of any type (D-27, E-A06)", async () => {
    await basic(1);
    await s.reply(5, "G001", "maybe", unc());
    await s.reply(30, "G001", "not sure yet", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    await s.assertFamilyA();
  });

  it("TC-C extra: X-37 question-only reply -> clarification + host notice forwarding the question", async () => {
    await basic(1);
    await s.reply(5, "G001", "What's the dress code?", nar("What's the dress code?"));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "CLARIFY@5"]);
    expect((await s.noticeEmails()).some((n) => n.body.includes("What's the dress code?"))).toBe(
      true,
    );
    await s.assertFamilyA();
  });
});

describe("Declines and opt-outs (TC-D)", () => {
  it("TC-D01 no thank-you on decline: only INVITE ever", async () => {
    await basic(1);
    await s.reply(5, "G001", "no", dec());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    await s.assertFamilyA();
  });

  it("TC-D02 decline then 'I can come now': DECLINED; host notice with message; no guest email (DEC-02, D-05)", async () => {
    await basic(1);
    await s.reply(5, "G001", "no", dec());
    await s.reply(30, "G001", "I can come now", att(0));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect(
      (await s.noticeEmails()).some(
        (n) =>
          n.subject.endsWith("declined guest wants to come") && n.body.includes("I can come now"),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-D03 opt-out with no answer: no more emails; DECLINED (DEC-03, DEC-04)", async () => {
    await basic(1);
    await s.reply(5, "G001", "stop emailing me", unc());
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect((await s.guest("G001")).suppressed).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-D04 opt-out with yes: no more emails; ATTENDING 2 if seated", async () => {
    await basic(1);
    await s.reply(5, "G001", "coming with wife, unsubscribe", att(1));
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    await s.assertFamilyA();
  });

  it("TC-D05 opted-out guest waitlisted: WAITLISTED; no waitlist email; host notice names the guest (DEC-05, X-63)", async () => {
    await basic(2, () => false, { cap: 2 });
    await s.reply(3, "G002", "yes with my husband", att(1));
    await s.reply(5, "G001", "coming with wife, unsubscribe", att(1));
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | WAITLISTED | 0");
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(
      (await s.noticeEmails()).some(
        (n) => n.subject.endsWith("opted-out guests to tell personally") && n.body.includes("G001"),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-D06 VIP opts out ('remove me'): DECLINED; no ESCALATION; host notice", async () => {
    await basic(1, () => true);
    await s.reply(5, "G001", "remove me", unc());
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | DECLINED | 0");
    expect((await s.outbound()).filter((o) => o.type === "ESCALATION")).toEqual([]);
    expect((await s.noticeEmails()).some((n) => n.subject.endsWith("VIP opted out"))).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-D07 yes then no: DECLINED; seat released; suppressed (DEC-07)", async () => {
    await basic(2, () => false, { cap: 1 });
    await s.reply(5, "G001", "yes", att(0));
    await s.reply(10, "G002", "yes", att(0));
    await s.reply(40, "G001", "sorry, can't", dec());
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | DECLINED | 0\nG002 | ATTENDING | 1");
    expect((await s.guest("G001")).suppressed).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-D08 guard blocks a forced REMINDER to a declined guest: not sent; logged (X-52, OUT-04)", async () => {
    await basic(1);
    await s.reply(5, "G001", "no", dec());
    await s.runUntil(6);
    const run = await s.event();
    const out = await send(
      s.ctx,
      { kind: "event", run },
      {
        to: "g001@x.test",
        recipient: { kind: "guest", guestId: "G001" },
        type: "REMINDER",
        seq: 1,
        ...reminderEmail(
          { eventId: run.eventId, eventName: run.eventName, closeAt: run.closeAt! },
          "Guest 1",
        ),
      },
    );
    expect(out).toBe("suppressed");
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
  });
});
