/**
 * Course test kit "Test A - Full event" (fixtures/test_a_full_event.xlsx), AUTOMATED mode:
 * replays the kit's Reply_Script at the SIM minutes on a fake clock (no real email) and compares with the
 * kit's own Expected_Guests, Expected_Emails and Expected_Report_Notices sheets (SIM rows).
 */
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { Scenario, minutesOf } from "./helpers/harness";
import { cellText, parseWorkbook, type RawSheet } from "@/lib/roster/parser";
import { cleanReplyText } from "@/lib/mail/inbound";
import type { Classification } from "@/lib/interpret/schema";

export const KIT = "fixtures/test_a_full_event.xlsx";
export const HOST = "omkumarsohani07@gmail.com";

/** The kit with only the yellow host cell filled in; every other sheet stays (X-28). */
export async function kitWithHost(host = HOST): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(readFileSync(KIT) as unknown as ArrayBuffer);
  const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "event details")!;
  const col = (ws.getRow(1).values as unknown[]).findIndex(
    (v) => String(v).trim() === "host_email",
  );
  ws.getRow(2).getCell(col).value = host;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type ScriptRow = {
  minute: number;
  guestId: string | null;
  from: string;
  kind: string;
  text: string;
  gold: Classification | null;
};

function parseDiets(s: string): string[][] {
  if (!s.trim()) return [];
  return s.split(";").map((part) => {
    const v = part.split(":").slice(1).join(":").trim();
    return v.split(/\s*,\s*|\s*\+\s*/).filter(Boolean);
  });
}

export function goldFor(
  intent: string,
  plus: string,
  diets: string,
  optOut: string,
  flags: string,
): Classification | null {
  if (intent === "-" || !intent) return null;
  const plusOnes = /^\d+$/.test(plus.trim()) ? Number(plus) : null;
  const people = parseDiets(diets).map((d, i) => ({
    who: i === 0 ? "guest" : `plus_one_${i}`,
    diet: d.length ? d : ["NONE"],
  }));
  const isQuestion = /question/.test(flags);
  return {
    intent: intent as Classification["intent"],
    plus_ones: intent === "DECLINED" ? 0 : plusOnes,
    party_size_clear: plusOnes !== null,
    attendance_clear: intent === "ATTENDING" || intent === "DECLINED",
    people:
      intent === "ATTENDING" ? (people.length ? people : [{ who: "guest", diet: ["NONE"] }]) : [],
    opt_out: /true/i.test(optOut),
    auto_reply: false,
    mentions_other_guests: /mentions_others/.test(flags),
    question_for_host: isQuestion ? "question" : null,
    suspicious_instructions: /suspicious/.test(flags),
    confidence: 0.95,
    evidence: "",
  };
}

export function sheet(sheets: RawSheet[], name: string): string[][] {
  return sheets.find((s) => s.name === name)!.rows.map((r) => r.map(cellText));
}

export async function readKit() {
  const sheets = await parseWorkbook(readFileSync(KIT));
  const script: ScriptRow[] = sheet(sheets, "Reply_Script")
    .slice(1)
    .filter((r) => r[0])
    .map((r) => ({
      minute: Number(r[0]),
      guestId: /^G\d+$/.test(r[2]) ? r[2] : null,
      from: r[3],
      kind: r[4],
      text: r[5] === "(empty body)" ? "" : r[5],
      gold: r[4] === "reply" ? goldFor(r[6], r[7], r[8], r[9], r[10]) : null,
    }));
  const guests = sheet(sheets, "Expected_Guests").filter((r) => r[0] === "SIM");
  const emails = sheet(sheets, "Expected_Emails").filter((r) => r[0] === "SIM");
  const rn = sheet(sheets, "Expected_Report_Notices");
  const report = rn.filter((r) => r[0].startsWith("REPORT")).map((r) => r[2] ?? "");
  const notices = rn.filter((r) => r[0] === "NOTICE (SIM)").map((r) => r[2]);
  const warnings = rn.filter((r) => r[0] === "WARNING").map((r) => r[2]);
  return { script, guests, emails, report, notices, warnings };
}

/** Kit notice code -> our host-notice topic. */
export const NOTICE_TOPICS: Record<string, RegExp> = {
  DECLINED_WANTS_BACK: /declined guest wants to come/i,
  GUEST_QUESTION: /guest question needs a human/i,
  LARGE_PARTY: /large party requested/i,
  LATE_REPLY: /reply received after close/i,
  MENTIONS_OTHER_GUESTS: /reply mentions other guests/i,
  OPTED_OUT_NOT_NOTIFIED: /opted-out guests to tell personally/i,
  PARTY_LARGER_THAN_CAPACITY: /party larger than the venue/i,
  PARTY_SPLIT: /waitlist and partly seated parties/i,
  STILL_UNCLEAR: /guests still unclear after follow-up/i,
  SUSPICIOUS_INSTRUCTIONS: /suspicious reply flagged/i,
  UNMATCHED_SENDER: /unmatched message/i,
  VIP_UNCLEAR: /VIP reply unclear/i,
};

/** Replays the kit's script into a scenario (shared with the History run). */
export async function replayScript(s: Scenario, script: ScriptRow[]) {
  for (const row of script) {
    if (row.kind === "unmatched") {
      s.raw(row.minute, {
        from: "stranger@outside.test",
        to: ["rsvp@bb.test"],
        subject: "Dinner",
        text: row.text,
        headers: {},
      });
      continue;
    }
    const g = await s.guest(row.guestId!);
    if (row.kind === "ooo") {
      await s.reply(row.minute, row.guestId!, row.text, undefined, {
        headers: { "Auto-Submitted": "auto-replied" },
        subject: "Automatic reply: invitation",
      });
      continue;
    }
    if (row.gold) s.answers.set(cleanReplyText(row.text).trim(), row.gold);
    await s.reply(row.minute, row.guestId!, row.text, undefined, {
      from: row.from.toLowerCase() === g.emailNorm ? undefined : row.from,
    });
  }
}

let s: Scenario;
afterEach(async () => s?.close());

describe("Course test kit: Test A - Full event (EV-21)", () => {
  it("TEST-A the as-supplied file (host placeholder) is rejected with the error in the response and no email at all", async () => {
    s = await Scenario.create();
    const r = await s.uploadBytes(readFileSync(KIT), "Test_A_Full_Event.xlsx");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.code)).toEqual(["X-16"]);
    expect(r.hostNotified).toBe(false);
    expect(s.transport.sent).toEqual([]);
  });

  it("TEST-A automated run matches Expected_Emails, Expected_Guests, the report and every SIM notice", async () => {
    const kit = await readKit();
    expect([
      kit.script.length,
      kit.emails.length,
      kit.guests.length,
      kit.report.length,
      kit.notices.length,
    ]).toEqual([16, 18, 8, 17, 12]);
    s = await Scenario.create();
    const up = await s.uploadBytes(await kitWithHost(), "Test_A_Full_Event.xlsx");
    expect(up.ok).toBe(true);
    if (!up.ok) return;
    // warnings: blank gap (default 20), blank VIP in row 5, 8 guests for 6 seats
    expect(up.warnings.map((w) => w.code).sort()).toEqual(["X-23", "X-26", "X-29"]);
    expect(up.warnings.find((w) => w.code === "X-29")!.message).toContain("20 minutes");
    expect(up.warnings.find((w) => w.code === "X-26")!.rows).toEqual([5]);
    expect((await s.event()).capacity).toBe(6);
    await replayScript(s, kit.script);
    await s.runUntil(61);

    // Expected_Emails (18, excluding host notices): order, minute, recipient, type, exact subject
    const out = (await s.outbound()).filter((o) => o.type !== "NOTICE");
    const got = out.map((o) => [
      String(minutesOf(o)),
      o.guestId === "HOST" ? "HOST" : `${o.guestId} ${o.toAddr}`,
      o.type,
      o.subject,
    ]);
    const want = kit.emails.map((r) => [r[2], r[3].startsWith("HOST") ? "HOST" : r[3], r[4], r[5]]);
    expect(got).toEqual(want);
    expect(out.find((o) => o.type === "ESCALATION")!.toAddr).toBe(HOST);

    // Final report, byte for byte
    expect(await s.report()).toBe(kit.report.join("\n") + "\n");

    // Expected_Guests
    for (const r of kit.guests) {
      const g = await s.guest(r[1]);
      expect(
        [
          g.emailNorm,
          g.vip ? "Yes" : "No",
          g.finalStatus,
          String(g.finalStatus === "ATTENDING" ? g.seated : 0),
          String(g.waitlistedPlusOnes ?? 0),
        ],
        r[1],
      ).toEqual([r[3], r[4], r[5], r[6], r[7]]);
      const types = out.filter((o) => o.guestId === r[1]).map((o) => o.type);
      expect(types.length, r[1]).toBe(Number(r[8]));
      const expanded = r[9].split(",").flatMap((t) => {
        const m = /^\s*(\w+)(?: x(\d+))?\s*$/.exec(t)!;
        return Array.from({ length: Number(m[2] ?? 1) }, () => m[1]);
      });
      expect(types, r[1]).toEqual(expanded);
    }

    // Every SIM notice, with the guest it names
    const notices = (await s.noticesRows()).map((n) => `${n.topic}\n${n.body}`);
    for (const line of kit.notices) {
      const [code, who] = line.split(" - ").map((x) => x.trim());
      const hit = notices.find(
        (n) => NOTICE_TOPICS[code].test(n) && (who === "-" || n.includes(who)),
      );
      expect(hit, `${code} ${who}`).toBeTruthy();
    }
    // nothing to G006 after he opted out, nothing to G008 after he declined, caterer never contacted
    expect(out.filter((o) => o.toAddr.includes("caterer"))).toEqual([]);
    await s.assertFamilyA();
  });
});
