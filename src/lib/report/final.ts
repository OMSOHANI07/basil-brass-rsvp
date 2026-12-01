/**
 * Final report (RPT-01..RPT-09, Appendix B). Plain text; byte-exact grammar:
 *   <guest lines>\n\nTotal headcount: N\n\nDietary requirements:\n<Label: n lines>\n
 */
import type { FinalStatus } from "../types";

export const DIET_LABELS: Record<string, string> = {
  VEGETARIAN: "Vegetarian",
  VEGAN: "Vegan",
  JAIN: "Jain",
  EGGETARIAN: "Eggetarian",
  HALAL: "Halal",
  KOSHER: "Kosher",
  GLUTEN_FREE: "Gluten-free",
  LACTOSE_FREE: "Lactose-free",
  NUT_ALLERGY: "Nut allergy",
  SHELLFISH_ALLERGY: "Shellfish allergy",
  DIABETIC: "Diabetic",
  NONE: "None",
};

export function dietLabel(code: string): string {
  if (code.startsWith("OTHER:")) return `Other (${code.slice(6).replace(/[:\n]/g, " ").trim()})`;
  return DIET_LABELS[code] ?? `Other (${code.toLowerCase()})`;
}

export type ReportLine = { guestId: string; status: FinalStatus; count: number };

/** Counts people in ATTENDING parties (seated people only, WL-06); a person with no requirement is None. */
export function dietCounts(seatedPeople: { diet: string[] }[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const p of seatedPeople) {
    const codes = p.diet.length ? [...new Set(p.diet)] : ["NONE"];
    for (const c of codes) {
      const label = dietLabel(c);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
  );
}

export function formatReport(lines: ReportLine[], seatedPeople: { diet: string[] }[]): string {
  const total = lines.reduce((s, l) => s + (l.status === "ATTENDING" ? l.count : 0), 0);
  const guestBlock = lines
    .map((l) => `${l.guestId} | ${l.status} | ${l.status === "ATTENDING" ? l.count : 0}\n`)
    .join("");
  const diets = total === 0 ? [["None", 0] as [string, number]] : dietCounts(seatedPeople);
  const dietBlock = diets.map(([label, n]) => `${label}: ${n}\n`).join("");
  return `${guestBlock}\nTotal headcount: ${total}\n\nDietary requirements:\n${dietBlock}`;
}

/** The seated people of a party: guest, then the first (seats - 1) plus-ones in the order mentioned. */
export function seatedPeopleOf(
  people: { who: string; diet: string[] }[] | null,
  seats: number,
): { diet: string[] }[] {
  const out: { diet: string[] }[] = [];
  for (let i = 0; i < seats; i++) out.push({ diet: people?.[i]?.diet ?? ["NONE"] });
  return out;
}

export const LINE_RE =
  /^(?<id>[^\s|]+) \| (?<st>ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (?<n>\d+)$/;
export const TOTAL_RE = /^Total headcount: (?<n>\d+)$/;
export const DIET_RE = /^(?<label>[^:]+): (?<n>\d+)$/;

/** F-07: CSV of the final report (guest_id, name, status, count, diets). */
export function reportCsv(
  rows: { guestId: string; name: string; status: string; count: number; diets: string }[],
): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return (
    [
      "guest_id,name,status,count,diets",
      ...rows.map((r) =>
        [r.guestId, r.name, r.status, String(r.count), r.diets].map(esc).join(","),
      ),
    ].join("\n") + "\n"
  );
}
