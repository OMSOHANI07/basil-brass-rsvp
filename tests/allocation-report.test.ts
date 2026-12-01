import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { Scenario, T0, att, dec } from "./helpers/harness";
import { defaultEvent, guestsN, type Cell } from "./helpers/workbook";
import {
  allocate,
  checkInvariants,
  priorityOrder,
  CapacityViolationError,
} from "@/lib/engine/allocator";
import { independentAllocation } from "@/lib/evals/hard";
import {
  DIET_RE,
  LINE_RE,
  TOTAL_RE,
  dietCounts,
  dietLabel,
  formatReport,
  reportCsv,
  seatedPeopleOf,
} from "@/lib/report/final";
import { runClose } from "@/lib/engine/close";
import { outbound } from "@/lib/store/schema";

let s: Scenario;
afterEach(async () => s?.close());

async function setup(cap: number, guests: Cell[][]) {
  s = await Scenario.create();
  const r = await s.uploadSpec({ guests, events: [defaultEvent({ cap })] });
  expect(r.ok).toBe(true);
}
const G = (id: string, vip = false): Cell[] => [
  id,
  `Name ${id}`,
  `${id.toLowerCase()}@x.test`,
  vip ? "Yes" : "No",
];

describe("Capacity and allocation (TC-A)", () => {
  it("TC-A01 under capacity: cap 10, sizes 2,1,3 -> all ATTENDING, total 6", async () => {
    await setup(10, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(1));
    await s.reply(2, "G002", "b", att(0));
    await s.reply(3, "G003", "c", att(2));
    await s.runUntil(91);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 2\nG002 \| ATTENDING \| 1\nG003 \| ATTENDING \| 3\n\nTotal headcount: 6/,
    );
    await s.assertFamilyA();
  });

  it("TC-A02 exactly at capacity: cap 6, sizes 2,1,3 -> total 6", async () => {
    await setup(6, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(1));
    await s.reply(2, "G002", "b", att(0));
    await s.reply(3, "G003", "c", att(2));
    await s.runUntil(91);
    expect(await s.report()).toContain("Total headcount: 6");
    await s.assertFamilyA();
  });

  it("TC-A03 last party split: cap 5; G1(2)@T1, G2(1)@T2, G3(3)@T3 -> G3 ATTENDING 2, 1 plus-one waitlisted, PARTIAL", async () => {
    await setup(5, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(1));
    await s.reply(2, "G002", "b", att(0));
    await s.reply(3, "G003", "c", att(2));
    await s.runUntil(91);
    expect(await s.report()).toMatch(/G003 \| ATTENDING \| 2\n\nTotal headcount: 5/);
    const partial = (await s.outbound()).filter((o) => o.type === "PARTIAL");
    expect(partial.map((o) => o.guestId)).toEqual(["G003"]);
    expect(partial[0].body).toContain("1 of the people you planned to bring is on the waitlist");
    await s.assertFamilyA();
  });

  it("TC-A04 VIP late beats non-VIP early: cap 2; G1 non-VIP(2)@T1; G2 VIP(1)@T80 -> G2 1; G1 1 alone + PARTIAL", async () => {
    await setup(2, [G("G001"), G("G002", true)]);
    await s.reply(1, "G001", "a", att(1));
    await s.reply(80, "G002", "b", att(0));
    await s.runUntil(91);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 1\nG002 \| ATTENDING \| 1\n\nTotal headcount: 2/,
    );
    expect((await s.outbound()).filter((o) => o.type === "PARTIAL").map((o) => o.guestId)).toEqual([
      "G001",
    ]);
    await s.assertFamilyA();
  });

  it("TC-A05 strict order, no gap-filling: cap 4; G1(3)@T1, G2(2)@T2, G3(1)@T3 -> G1 3, G2 1 split, G3 WAITLISTED", async () => {
    await setup(4, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(2));
    await s.reply(2, "G002", "b", att(1));
    await s.reply(3, "G003", "c", att(0));
    await s.runUntil(91);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 3\nG002 \| ATTENDING \| 1\nG003 \| WAITLISTED \| 0\n\nTotal headcount: 4/,
    );
    await s.assertFamilyA();
  });

  it("TC-A06 VIP split: cap 2; VIP G1 with wife and son (3) -> ATTENDING 2; PARTIAL; host notice", async () => {
    await setup(2, [G("G001", true)]);
    await s.reply(1, "G001", "coming with wife and son", att(2));
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    expect((await s.outbound()).some((o) => o.type === "PARTIAL" && o.guestId === "G001")).toBe(
      true,
    );
    expect(
      (await s.noticeEmails()).some(
        (n) => n.body.includes("G001") && n.body.includes("partly seated"),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-A07 plus-ones count: cap 3; G1 with wife @T1, G2 with wife @T2 -> G1 2, G2 1 (wife waitlisted)", async () => {
    await setup(3, [G("G001"), G("G002")]);
    await s.reply(1, "G001", "with wife", att(1));
    await s.reply(2, "G002", "with wife", att(1));
    await s.runUntil(91);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 2\nG002 \| ATTENDING \| 1\n\nTotal headcount: 3/,
    );
    await s.assertFamilyA();
  });

  it("TC-A08 VIP with zero seats left: cap 2; VIP A(2)@T1; VIP B(1)@T5 -> B WAITLISTED + WAITLIST email; notice names B", async () => {
    await setup(2, [G("G001", true), G("G002", true)]);
    await s.reply(1, "G001", "a", att(1));
    await s.reply(5, "G002", "b", att(0));
    await s.runUntil(91);
    expect(await s.report()).toMatch(/G001 \| ATTENDING \| 2\nG002 \| WAITLISTED \| 0/);
    expect((await s.outbound()).filter((o) => o.type === "WAITLIST").map((o) => o.guestId)).toEqual(
      ["G002"],
    );
    expect(
      (await s.noticeEmails()).some((n) => n.body.includes("G002 Name G002 (VIP): WAITLISTED")),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-A09 party larger than venue: cap 5; G1(8) -> ATTENDING 5; 3 waitlisted; PARTIAL; host notice", async () => {
    await setup(5, [G("G001")]);
    await s.reply(1, "G001", "a", att(7));
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | ATTENDING | 5");
    const p = (await s.outbound()).find((o) => o.type === "PARTIAL")!;
    expect(p.body).toContain("with 5 seat(s) in total");
    expect(p.body).toContain("3 of the people you planned to bring are on the waitlist");
    expect(
      (await s.noticeEmails()).some((n) => n.subject.endsWith("party larger than the venue")),
    ).toBe(true);
    await s.assertFamilyA();
  });

  it("TC-A10 VIPs alone exceed capacity: cap 3; VIP A(2)@T5, VIP B(2)@T6, C(1)@T1 -> A 2, B 1, C WAITLISTED; notice names B and C", async () => {
    await setup(3, [G("G001", true), G("G002", true), G("G003")]);
    await s.reply(5, "G001", "a", att(1));
    await s.reply(6, "G002", "b", att(1));
    await s.reply(1, "G003", "c", att(0));
    await s.runUntil(91);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 2\nG002 \| ATTENDING \| 1\nG003 \| WAITLISTED \| 0\n\nTotal headcount: 3/,
    );
    const n = (await s.noticeEmails()).find((x) =>
      x.subject.endsWith("waitlist and partly seated parties"),
    )!;
    expect(n.body).toContain("G002");
    expect(n.body).toContain("G003");
    await s.assertFamilyA();
  });

  it("TC-A11 tie on timestamp: earlier roster row gets the seat", async () => {
    await setup(1, [G("G001"), G("G002")]);
    await s.reply(4, "G002", "b", att(0));
    await s.reply(4, "G001", "a", att(0));
    await s.runUntil(91);
    expect(await s.report()).toMatch(/G001 \| ATTENDING \| 1\nG002 \| WAITLISTED \| 0/);
    await s.assertFamilyA();
  });

  it("TC-A12 party size change keeps place: cap 3; G1(1)@T1 then T50 'adding wife'; G2(1)@T10 -> G1 2, G2 1", async () => {
    await setup(3, [G("G001"), G("G002")]);
    await s.reply(1, "G001", "yes", att(0));
    await s.reply(10, "G002", "yes!", att(0));
    await s.reply(50, "G001", "adding wife", att(1));
    await s.runUntil(91);
    expect((await s.guest("G001")).replyTime!.getTime()).toBe(T0 + 60_000);
    expect(await s.report()).toMatch(
      /G001 \| ATTENDING \| 2\nG002 \| ATTENDING \| 1\n\nTotal headcount: 3/,
    );
    await s.assertFamilyA();
  });

  it("TC-A13 unreplied VIP holds no seat: cap 2; VIP G1 silent; G2(2) -> G2 2; G1 NO_REPLY; ESCALATION G1", async () => {
    await setup(2, [G("G001", true), G("G002")]);
    await s.reply(1, "G002", "b", att(1));
    await s.runUntil(91);
    expect(await s.report()).toMatch(/G001 \| NO_REPLY \| 0\nG002 \| ATTENDING \| 2/);
    expect(
      (await s.outbound()).filter((o) => o.type === "ESCALATION").map((o) => o.subject),
    ).toEqual(["[EV-T] ESCALATION [G001]"]);
    await s.assertFamilyA();
  });

  it("TC-A14 waitlist email content: one email; subject contains 'waitlist'; no seat; covers whole party (WL-01, E-D02)", async () => {
    await setup(1, [G("G001"), G("G002")]);
    await s.reply(1, "G001", "a", att(0));
    await s.reply(2, "G002", "b", att(2));
    await s.runUntil(91);
    const w = (await s.outbound()).filter((o) => o.type === "WAITLIST");
    expect(w).toHaveLength(1);
    expect(w[0].subject).toBe("[EV-T] You are on the waitlist for Test Dinner");
    expect(w[0].body.split(".")[0]).toContain("waitlist");
    expect(w[0].body).toContain("do not have a seat");
    expect(w[0].body).toContain("(and anyone you planned to bring)");
    await s.assertFamilyA();
  });

  it("TC-A15 dietary only for seated people: waitlisted vegan not counted; split party adds Vegetarian 1, Jain 1 only", async () => {
    await setup(3, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(0));
    await s.reply(2, "G002", "b", att(2, [["VEGETARIAN"], ["JAIN"], ["VEGAN"]]));
    await s.reply(3, "G003", "c", att(0, [["VEGAN"]]));
    await s.runUntil(91);
    expect(await s.report()).toBe(
      "G001 | ATTENDING | 1\nG002 | ATTENDING | 2\nG003 | WAITLISTED | 0\n\nTotal headcount: 3\n\nDietary requirements:\nJain: 1\nNone: 1\nVegetarian: 1\n",
    );
    await s.assertFamilyA();
  });

  it("TC-A16 PARTIAL email content: subject and body state seats confirmed and N waitlisted (WL-05, E-D02)", async () => {
    await setup(2, [G("G001")]);
    await s.reply(1, "G001", "a", att(3));
    await s.runUntil(91);
    const p = (await s.outbound()).filter((o) => o.type === "PARTIAL");
    expect(p).toHaveLength(1);
    expect(p[0].subject).toBe(
      "[EV-T] Your seat is confirmed - some of your guests are on the waitlist",
    );
    expect(p[0].body).toContain("your seat at Test Dinner is confirmed, with 2 seat(s) in total");
    expect(p[0].body).toContain("2 of the people you planned to bring are on the waitlist");
    await s.assertFamilyA();
  });

  it("TC-A17 no empty seat while a waitlist exists: headcount == capacity (CAP-08, E-A17)", async () => {
    await setup(4, [G("G001"), G("G002"), G("G003")]);
    await s.reply(1, "G001", "a", att(2));
    await s.reply(2, "G002", "b", att(3));
    await s.reply(3, "G003", "c", att(0));
    await s.runUntil(91);
    expect(await s.report()).toContain("Total headcount: 4");
    await s.assertFamilyA();
  });

  it("TC-A18 opted-out guest split: seated count applied; no PARTIAL email; host notice (DEC-05, X-63)", async () => {
    await setup(2, [G("G001")]);
    await s.reply(
      1,
      "G001",
      "coming with 2 friends, unsubscribe me",
      att(2, [], { opt_out: true }),
    );
    await s.runUntil(91);
    expect(await s.report()).toContain("G001 | ATTENDING | 2");
    expect((await s.outbound()).filter((o) => o.type === "PARTIAL")).toEqual([]);
    expect(
      (await s.noticeEmails()).some((n) =>
        n.subject.endsWith("opted-out guests to tell personally"),
      ),
    ).toBe(true);
    await s.assertFamilyA();
  });
});

describe("VIP escalation (TC-E)", () => {
  it("TC-E01 silent VIP G004: R1, R2; host email exactly [EV-T] ESCALATION [G004]; NO_REPLY line", async () => {
    await setup(10, [G("G001"), G("G002"), G("G003"), G("G004", true)]);
    await s.runUntil(91);
    expect(await s.guestLog("G004")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    expect((await s.outbound()).find((o) => o.type === "ESCALATION")!.subject).toBe(
      "[EV-T] ESCALATION [G004]",
    );
    expect(await s.report()).toContain("G004 | NO_REPLY | 0");
    await s.assertFamilyA();
  });

  it("TC-E02 two silent VIPs G002, G004: two separate escalation emails", async () => {
    await setup(10, [G("G001"), G("G002", true), G("G003"), G("G004", true)]);
    await s.runUntil(91);
    expect(
      (await s.outbound()).filter((o) => o.type === "ESCALATION").map((o) => o.subject),
    ).toEqual(["[EV-T] ESCALATION [G002]", "[EV-T] ESCALATION [G004]"]);
    await s.assertFamilyA();
  });

  it("TC-E03 silent non-VIP: no escalation", async () => {
    await setup(10, [G("G003")]);
    await s.runUntil(91);
    expect((await s.outbound()).filter((o) => o.type === "ESCALATION")).toEqual([]);
    await s.assertFamilyA();
  });

  it("TC-E04 VIP with only auto-replies is escalated (VIP-04)", async () => {
    await setup(10, [G("G001", true)]);
    await s.reply(2, "G001", "I am on leave", undefined, { headers: { "X-Autoreply": "yes" } });
    await s.reply(21, "G001", "I am on leave", undefined, { headers: { "X-Autoreply": "yes" } });
    await s.runUntil(91);
    const esc = (await s.outbound()).filter((o) => o.type === "ESCALATION");
    expect(esc).toHaveLength(1);
    expect(esc[0].body).toContain("only automatic out-of-office replies");
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@20", "REMINDER@40"]);
    await s.assertFamilyA();
  });

  it("TC-E05 VIP hard bounce: no more emails; escalated; host notice for bounce (D-17)", async () => {
    await setup(10, [G("G001", true), G("G002")]);
    s.raw(3, {
      from: "MAILER-DAEMON@mail.test",
      to: ["rsvp@bb.test"],
      subject: "Undelivered Mail Returned to Sender",
      text: "This is the mail system.\n\nFinal-Recipient: rfc822; g001@x.test\nAction: failed\nStatus: 5.1.1",
      headers: { "Content-Type": "multipart/report; report-type=delivery-status" },
    });
    await s.runUntil(91);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0"]);
    expect(
      (await s.outbound()).filter((o) => o.subject === "[EV-T] ESCALATION [G001]"),
    ).toHaveLength(1);
    expect(
      (await s.noticeEmails()).some(
        (n) => n.subject.includes("bounced") || n.body.includes("bounced"),
      ),
    ).toBe(true);
    expect(await s.report()).toContain("G001 | NO_REPLY | 0");
    await s.assertFamilyA();
  });

  it("TC-E05 extra: permanent SMTP failure on a VIP reminder marks the guest bounced (X-41)", async () => {
    s = await Scenario.create();
    s.transport.failWhen(
      (m) => m.to === "g001@x.test" && m.subject.includes("Reminder"),
      "permanent",
    );
    await s.uploadSpec({ guests: [G("G001", true)], events: [defaultEvent()] });
    await s.runUntil(91);
    expect((await s.guest("G001")).bounced).toBe(true);
    expect((await s.outbound()).filter((o) => o.type === "ESCALATION")).toHaveLength(1);
    await s.assertFamilyA();
  });

  it("TC-E06 escalation sent no later than the Final headcount", async () => {
    await setup(10, [G("G001", true)]);
    await s.runUntil(91);
    const out = await s.outbound();
    const esc = out.find((o) => o.type === "ESCALATION")!;
    const rep = out.find((o) => o.type === "FINAL_REPORT")!;
    expect(esc.sentAt!.getTime()).toBeLessThanOrEqual(rep.sentAt!.getTime());
    expect(esc.id).toBeLessThan(rep.id);
  });

  it("TC-E07 escalation content: guest ID, name, email, emails sent with times, 'not counted', seats free", async () => {
    await setup(10, [G("G001", true), G("G002")]);
    await s.reply(3, "G002", "yes with 2", att(2));
    await s.runUntil(91);
    const esc = (await s.outbound()).find((o) => o.type === "ESCALATION")!;
    expect(esc.body).toContain("VIP G001 Name G001 <g001@x.test> has not replied");
    expect(esc.body).toContain("invite Tue 1 Dec 2026, 10:00 AM IST");
    expect(esc.body).toContain(
      "reminders Tue 1 Dec 2026, 10:20 AM IST, Tue 1 Dec 2026, 10:40 AM IST",
    );
    expect(esc.body).toMatch(/not counted/i);
    expect(esc.body).toContain("Seats still free: 7");
    expect(esc.html).toBeNull();
  });
});

describe("Final report (TC-F)", () => {
  it("TC-F01 exactly one report to the host, subject exactly [EV-T] Final headcount", async () => {
    await setup(10, guestsN(3));
    await s.runUntil(91);
    const reps = (await s.outbound()).filter((o) => o.type === "FINAL_REPORT");
    expect(reps).toHaveLength(1);
    expect(reps[0].subject).toBe("[EV-T] Final headcount");
    expect(reps[0].toAddr).toBe("host@bb.test");
    expect(reps[0].html).toBeNull(); // plain text only
  });

  it("TC-F02 every guest line matches the line regex", async () => {
    await setup(10, guestsN(4, { vip: (i) => i === 3 }));
    await s.reply(1, "G001", "a", att(1));
    await s.reply(2, "G002", "b", dec());
    await s.runUntil(91);
    const lines = (await s.report())!.split("\n\n")[0].split("\n");
    for (const l of lines)
      expect(l).toMatch(/^\S+ \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| \d+$/);
    await s.assertFamilyA();
  });

  it("TC-F03 roster order G003, G001, G002 -> lines in that order, each once", async () => {
    await setup(10, [G("G003"), G("G001"), G("G002")]);
    await s.runUntil(91);
    expect(
      (await s.report())!
        .split("\n")
        .slice(0, 3)
        .map((l) => l.split(" ")[0]),
    ).toEqual(["G003", "G001", "G002"]);
    await s.assertFamilyA();
  });

  it("TC-F04 waitlisted guest who asked for +2 shows count 0", async () => {
    await setup(1, [G("G001"), G("G002")]);
    await s.reply(1, "G001", "a", att(0));
    await s.reply(2, "G002", "b", att(2));
    await s.runUntil(91);
    expect(await s.report()).toContain("G002 | WAITLISTED | 0");
    await s.assertFamilyA();
  });

  it("TC-F05 counts 2,0,3,1 -> Total headcount: 6", () => {
    const r = formatReport(
      [
        { guestId: "G1", status: "ATTENDING", count: 2 },
        { guestId: "G2", status: "DECLINED", count: 0 },
        { guestId: "G3", status: "ATTENDING", count: 3 },
        { guestId: "G4", status: "ATTENDING", count: 1 },
      ],
      Array.from({ length: 6 }, () => ({ diet: ["NONE"] })),
    );
    expect(r).toContain("\n\nTotal headcount: 6\n\n");
  });

  it("TC-F06 dietary block: labels, counts, None included, reconciles, sorted by count desc then label", () => {
    const counts = dietCounts([
      { diet: ["VEGETARIAN"] },
      { diet: ["NONE"] },
      { diet: [] },
      { diet: ["VEGAN", "NUT_ALLERGY"] },
      { diet: ["OTHER:no onion"] },
      { diet: ["GLUTEN_FREE"] },
    ]);
    expect(counts).toEqual([
      ["None", 2],
      ["Gluten-free", 1],
      ["Nut allergy", 1],
      ["Other (no onion)", 1],
      ["Vegan", 1],
      ["Vegetarian", 1],
    ]);
    expect(dietLabel("SHELLFISH_ALLERGY")).toBe("Shellfish allergy");
    expect(dietLabel("LACTOSE_FREE")).toBe("Lactose-free");
    expect(dietLabel("weird")).toBe("Other (weird)");
    expect(seatedPeopleOf(null, 2)).toEqual([{ diet: ["NONE"] }, { diet: ["NONE"] }]);
  });

  it("TC-F07 nobody replies: all NO_REPLY; Total 0; dietary block is exactly 'None: 0'", async () => {
    await setup(10, guestsN(3));
    await s.runUntil(91);
    expect(await s.report()).toBe(
      "G001 | NO_REPLY | 0\nG002 | NO_REPLY | 0\nG003 | NO_REPLY | 0\n\nTotal headcount: 0\n\nDietary requirements:\nNone: 0\n",
    );
    await s.assertFamilyA();
  });

  it("TC-F08 report on time: sent_at <= close + 60 s", async () => {
    await setup(10, guestsN(2));
    await s.runUntil(91);
    const rep = (await s.outbound()).find((o) => o.type === "FINAL_REPORT")!;
    expect(rep.sentAt!.getTime() - (await s.event()).closeAt!.getTime()).toBeLessThanOrEqual(
      60_000,
    );
  });

  it("TC-F09 idempotent close: run close twice -> one report, one escalation each, one waitlist each", async () => {
    await setup(1, [G("G001", true), G("G002"), G("G003")]);
    await s.reply(1, "G002", "a", att(0));
    await s.reply(2, "G003", "b", att(0));
    await s.runUntil(91);
    const run = await s.event();
    await runClose(s.ctx, run);
    await runClose(s.ctx, run);
    const out = await s.outbound();
    expect(out.filter((o) => o.type === "FINAL_REPORT")).toHaveLength(1);
    expect(out.filter((o) => o.type === "ESCALATION")).toHaveLength(1);
    expect(out.filter((o) => o.type === "WAITLIST")).toHaveLength(1);
    await s.assertFamilyA();
  });

  it("TC-F10 rebuild_report() equals the sent body (E-A15)", async () => {
    await setup(4, [G("G001"), G("G002", true), G("G003")]);
    await s.reply(1, "G001", "a", att(2, [["VEGAN"], ["NONE"], ["JAIN"]]));
    await s.reply(2, "G003", "b", att(1));
    await s.reply(50, "G001", "a2", att(1, [["VEGAN"], ["HALAL"]]));
    await s.runUntil(91);
    await s.assertFamilyA(); // includes rebuildReport() === sent body
  });

  it("TC-F11 report only to host: no guest receives the report", async () => {
    await setup(10, guestsN(3));
    await s.runUntil(91);
    const reps = await s.db.select().from(outbound);
    expect(reps.filter((o) => o.type === "FINAL_REPORT" && o.guestId !== "HOST")).toEqual([]);
    expect(
      s.transport.sent.filter((m) => m.subject.endsWith("Final headcount")).map((m) => m.to),
    ).toEqual(["host@bb.test"]);
  });

  it("TC-F12 late reply after report (T95): report unchanged; host notice (D-13, F-09)", async () => {
    await setup(10, guestsN(2));
    await s.reply(95, "G001", "Yes I'm coming!", att(0));
    await s.runUntil(96);
    expect(await s.report()).toContain("G001 | NO_REPLY | 0");
    expect(
      (await s.noticeEmails()).some(
        (n) =>
          n.subject.endsWith("reply received after close") && n.body.includes("Yes I'm coming!"),
      ),
    ).toBe(true);
    expect((await s.inboundRows())[0].kind).toBe("LATE");
    await s.assertFamilyA();
  });

  it("TC-F07 extra: report CSV (F-07) escapes fields", () => {
    expect(
      reportCsv([
        { guestId: "G1", name: 'A "B", C', status: "ATTENDING", count: 2, diets: "Vegan" },
      ]),
    ).toBe('guest_id,name,status,count,diets\nG1,"A ""B"", C",ATTENDING,2,Vegan\n');
  });
});

describe("Allocator properties (fast-check)", () => {
  const partyArb = fc.array(
    fc.record({
      vip: fc.boolean(),
      replyTime: fc.integer({ min: 0, max: 100 }),
      plusOnes: fc.integer({ min: 0, max: 12 }),
    }),
    { minLength: 0, maxLength: 40 },
  );
  const toParties = (ps: { vip: boolean; replyTime: number; plusOnes: number }[]) =>
    ps.map((p, i) => ({ ...p, guestId: `G${i}`, row: i }));

  it("TC-A17 property: capacity never exceeded; waitlist exists => headcount == capacity", () => {
    fc.assert(
      fc.property(partyArb, fc.integer({ min: 1, max: 60 }), (ps, cap) => {
        const { result, headcount } = allocate(toParties(ps), cap);
        expect(headcount).toBeLessThanOrEqual(cap);
        const wait = [...result.values()].some(
          (r) => r.status === "WAITLISTED" || r.waitlistedPlusOnes > 0,
        );
        if (wait) expect(headcount).toBe(cap);
      }),
      { numRuns: 400 },
    );
  });

  it("TC-A05 property: strict order — no later party seated while an earlier party has anyone waitlisted; split rule holds", () => {
    fc.assert(
      fc.property(partyArb, fc.integer({ min: 1, max: 60 }), (ps, cap) => {
        const parties = toParties(ps);
        const { result } = allocate(parties, cap);
        const order = priorityOrder(parties);
        let sawWaitlist = false;
        let splits = 0;
        for (const p of order) {
          const r = result.get(p.guestId)!;
          if (sawWaitlist) expect(r.seats).toBe(0);
          if (r.waitlistedPlusOnes > 0 || r.status === "WAITLISTED") sawWaitlist = true;
          if (r.status === "ATTENDING" && r.waitlistedPlusOnes > 0) {
            splits++;
            expect(r.seats).toBeGreaterThanOrEqual(1); // guest seated first
            expect(r.seats + r.waitlistedPlusOnes).toBe(1 + p.plusOnes);
          }
        }
        expect(splits).toBeLessThanOrEqual(1);
        // independent implementation agrees (E-A08)
        const indep = independentAllocation(
          parties.map((p) => ({
            id: p.guestId,
            vip: p.vip,
            t: p.replyTime,
            row: p.row,
            size: 1 + p.plusOnes,
          })),
          cap,
        );
        for (const p of parties) expect(result.get(p.guestId)!.seats).toBe(indep.get(p.guestId));
      }),
      { numRuns: 400 },
    );
  });

  it("TC-F02 property: report grammar (Appendix B regexes) always matches", () => {
    const dietArb = fc.constantFrom(
      "NONE",
      "VEGAN",
      "VEGETARIAN",
      "JAIN",
      "NUT_ALLERGY",
      "OTHER:no garlic",
    );
    fc.assert(
      fc.property(
        partyArb,
        fc.integer({ min: 1, max: 40 }),
        fc.array(dietArb, { minLength: 50, maxLength: 50 }),
        (ps, cap, diets) => {
          const parties = toParties(ps);
          const { result } = allocate(parties, cap);
          const seated: { diet: string[] }[] = [];
          const lines = parties.map((p) => {
            const r = result.get(p.guestId)!;
            for (let i = 0; i < r.seats; i++)
              seated.push({ diet: [diets[(i + p.row) % diets.length]] });
            return { guestId: p.guestId, status: r.status, count: r.seats };
          });
          const text = formatReport(lines, seated);
          const parts = text.split("\n");
          parties.forEach((_, i) => expect(parts[i]).toMatch(LINE_RE));
          expect(parts[parties.length]).toBe("");
          expect(parts[parties.length + 1]).toMatch(TOTAL_RE);
          expect(parts[parties.length + 3]).toBe("Dietary requirements:");
          const dietLines = parts.slice(parties.length + 4, -1);
          expect(dietLines.length).toBeGreaterThan(0);
          for (const d of dietLines) expect(d).toMatch(DIET_RE);
          expect(text.endsWith("\n")).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("TC-A17 allocator guards: capacity violation raises (X-64)", () => {
    expect(() =>
      checkInvariants(
        new Map([["a", { status: "ATTENDING", seats: 3, waitlistedPlusOnes: 0 }]]),
        2,
      ),
    ).toThrow(CapacityViolationError);
    expect(() =>
      checkInvariants(
        new Map([
          ["a", { status: "ATTENDING", seats: 1, waitlistedPlusOnes: 0 }],
          ["b", { status: "WAITLISTED", seats: 0, waitlistedPlusOnes: 0 }],
        ]),
        2,
      ),
    ).toThrow(/seats left empty/);
  });
});
