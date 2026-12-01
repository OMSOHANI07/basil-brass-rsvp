/** Course test kit helpers (Test A): read the kit sheets, fill the host cell, replay Reply_Script. */
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import type { Scenario } from "./harness";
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

export async function readKit(path = KIT) {
  const sheets = await parseWorkbook(readFileSync(path));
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
