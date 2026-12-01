import { afterEach, describe, expect, it } from "vitest";
import { Scenario, T0, att, dec, unc, minutesOf } from "./helpers/harness";
import type { Cell } from "./helpers/workbook";

const GOLDEN_GUESTS: Cell[][] = [
  ["G001", "Asha", "asha@x.test", "Yes"],
  ["G002", "Rahul", "rahul@x.test", "No"],
  ["G003", "Meera", "meera@x.test", "No"],
  ["G004", "Karan", "karan@x.test", "Yes"],
  ["G005", "Neha", "neha@x.test", "No"],
  ["G006", "Vikram", "vikram@x.test", "No"],
  ["G007", "Sana", "sana@x.test", "No"],
  ["G008", "Arjun", "arjun@x.test", "Yes"],
];
export const GOLDEN_EVENT: Cell[] = ["EV-01", "Client Dinner", 7, "host@bb.test", 20, 90];

export const GOLDEN_REPORT = `G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | ATTENDING | 3
G004 | NO_REPLY | 0
G005 | WAITLISTED | 0
G006 | ATTENDING | 1
G007 | NO_REPLY | 0
G008 | ATTENDING | 1

Total headcount: 7

Dietary requirements:
None: 4
Jain: 1
Vegan: 1
Vegetarian: 1
`;

export async function goldenScenario(s: Scenario) {
  const up = await s.uploadSpec({ guests: GOLDEN_GUESTS, events: [GOLDEN_EVENT] });
  expect(up.ok).toBe(true);
  await s.reply(
    5,
    "G001",
    "Yes, coming with my husband. I'm vegetarian, he eats everything.",
    att(1, [["VEGETARIAN"], ["NONE"]]),
  );
  await s.reply(10, "G002", "Sorry, I'm travelling that week.", dec());
  await s.reply(
    12,
    "G003",
    "Count me in with my wife and son. Wife is vegan.",
    att(2, [["NONE"], ["VEGAN"], ["NONE"]]),
  );
  await s.reply(15, "G005", "maybe, let me check", unc());
  await s.reply(25, "G006", "Yes, +1", att(1));
  await s.reply(30, "G005", "Yes I'll be there, gluten-free please", att(0, [["GLUTEN_FREE"]]));
  await s.reply(50, "G008", "I'll come alone, Jain food", att(0, [["JAIN"]]));
}

describe("TC-X01 golden end-to-end scenario", () => {
  let s: Scenario;
  afterEach(async () => s?.close());

  it("TC-X01 golden scenario: 20 emails, exact order/timing and the exact report", async () => {
    s = await Scenario.create();
    await goldenScenario(s);
    await s.runUntil(91);
    const out = (await s.outbound()).filter((o) => o.type !== "NOTICE");
    const log = out.map((o) => `${minutesOf(o)} ${o.type} ${o.guestId}`);
    expect(log).toEqual([
      "0 INVITE G001",
      "0 INVITE G002",
      "0 INVITE G003",
      "0 INVITE G004",
      "0 INVITE G005",
      "0 INVITE G006",
      "0 INVITE G007",
      "0 INVITE G008",
      "15 CLARIFY G005",
      "20 REMINDER G004",
      "20 REMINDER G006",
      "20 REMINDER G007",
      "20 REMINDER G008",
      "40 REMINDER G004",
      "40 REMINDER G007",
      "40 REMINDER G008",
      "90 ESCALATION HOST",
      "90 WAITLIST G005",
      "90 PARTIAL G006",
      "90 FINAL_REPORT HOST",
    ]);
    expect(out).toHaveLength(20);
    const report = out.find((o) => o.type === "FINAL_REPORT")!;
    expect(report.subject).toBe("[EV-01] Final headcount");
    expect(report.body).toBe(GOLDEN_REPORT);
    expect(out.find((o) => o.type === "ESCALATION")!.subject).toBe("[EV-01] ESCALATION [G004]");
    // TC-S04: every email (notices included) starts with [EV-01]
    for (const o of await s.outbound()) expect(o.subject.startsWith("[EV-01] ")).toBe(true);
    // G002 receives nothing after the invitation
    expect(await s.guestLog("G002")).toEqual(["INVITE@0"]);
    // host notice for G006's split goes at close (not counted in the 20)
    const notices = await s.noticeEmails();
    expect(notices.some((n) => n.body.includes("G006") && minutesOf(n) === 90)).toBe(true);
    const g5 = await s.guest("G005");
    expect(g5.replyTime!.getTime()).toBe(T0 + 30 * 60_000); // CAP-05: time of the clear reply
    expect((await s.event()).status).toBe("CLOSED");
    await s.assertFamilyA();
  });
});
