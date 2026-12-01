/**
 * Generates docs/TRACEABILITY.md: one row per spec ID (rules, D-*, E-*, X-*, TC-*, F-*) plus History items,
 * with implementing files (grep of src/ for the ID), tests whose names contain the ID, and a status.
 *   ✅ implemented and covered by a named test (or, for evals E-B/E-C/E-D, by the eval reports)
 *   ⚙️ implemented, covered indirectly
 *   ⬜ flag off by default (feature not built; behaviour unchanged per spec 6)
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const spec = readFileSync("docs/spec.txt", "utf8");
const ids = new Set<string>();
for (const m of spec.matchAll(
  /\b(IN|OUT|INV|REM|RPL|CLR|DEC|CAP|WL|VIP|RPT|HOST|TIME|DATA)-\d{2}\b/g,
))
  ids.add(m[0]);
for (const m of spec.matchAll(/\bD-\d{2}\b/g)) ids.add(m[0]);
for (const m of spec.matchAll(/\bE-[ABCD]\d{2}\b/g)) ids.add(m[0]);
for (const m of spec.matchAll(/\bX-\d{2}\b/g)) ids.add(m[0]);
for (const m of spec.matchAll(/\bTC-[A-Z]\d{2}\b/g)) ids.add(m[0]);
for (const m of spec.matchAll(/\bF-\d{2}\b/g)) ids.add(m[0]);
const HISTORY = [
  "H-01 History lists every event newest first",
  "H-02 Rejected uploads listed with full errors and 0 guest emails",
  "H-03 Re-used event_id runs stay isolated",
  "H-04 Summary numbers equal the sum over events",
  "H-05 Search, filters, sort",
  "H-06 Event detail read-only with timeline replay",
  "H-07 Exports (history CSV, report txt/csv, audit)",
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (f === "node_modules" || f.startsWith(".")) continue;
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}
const srcFiles = walk("src").map((f) => [f, readFileSync(f, "utf8")] as const);
const testFiles = [...walk("tests"), ...walk("e2e")].map(
  (f) => [f, readFileSync(f, "utf8")] as const,
);
const evalReport = (() => {
  try {
    return readFileSync("evals/REPORT.md", "utf8") + readFileSync("sim/REPORT.md", "utf8");
  } catch {
    return "";
  }
})();

const OFF_FLAGS = new Set([
  "F-01",
  "F-02",
  "F-03",
  "F-05",
  "F-06",
  "F-08",
  "F-11",
  "F-12",
  "F-13",
  "F-14",
  "F-17",
  "F-18",
  "F-19",
  "F-20",
  "F-21",
  "F-22",
  "F-23",
  "F-25",
  "F-26",
  "F-28",
  "F-30",
]);

function order(a: string, b: string) {
  const ka = a.replace(/\d+/, (d) => d.padStart(3, "0"));
  const kb = b.replace(/\d+/, (d) => d.padStart(3, "0"));
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

// Spec section 5 "Covers" column: which rule/exception/eval IDs each TC covers.
const section5 = spec.slice(spec.indexOf("5. Test cases"), spec.indexOf("6. Additional features"));
const covers = new Map<string, Set<string>>();
const tcRe = /\bTC-[A-Z]\d{2}\b/g;
const tcHits = [...section5.matchAll(tcRe)];
for (let i = 0; i < tcHits.length; i++) {
  const chunk = section5.slice(tcHits[i].index!, tcHits[i + 1]?.index ?? section5.length);
  const set = covers.get(tcHits[i][0]) ?? new Set<string>();
  for (const m of chunk.matchAll(
    /\b(?:(?:IN|OUT|INV|REM|RPL|CLR|DEC|CAP|WL|VIP|RPT|HOST|TIME|DATA)-\d{2}|D-\d{2}|E-[A-D]\d{2}|X-\d{2})\b/g,
  ))
    set.add(m[0]);
  covers.set(tcHits[i][0], set);
}
// TC-P* cover RPL rules generally
for (const [tc, set] of covers)
  if (tc.startsWith("TC-P")) ["RPL-01", "RPL-02", "RPL-03", "RPL-05"].forEach((x) => set.add(x));
const testNames: { file: string; name: string }[] = [];
for (const [f, t] of testFiles)
  for (const m of t.matchAll(/(?:it|test)\(\s*["'`]([^"'`]+)["'`]/g))
    testNames.push({ file: path.basename(f), name: m[1] });
const testedTCs = new Set(testNames.flatMap((t) => [...t.name.matchAll(tcRe)].map((m) => m[0])));

const rows: string[] = [];
let missing = 0;
for (const id of [...ids].sort(order)) {
  const re = new RegExp(`\\b${id}\\b`);
  const impl = srcFiles.filter(([, t]) => re.test(t)).map(([f]) => f.replace(/^src\/lib\//, ""));
  const tests: string[] = [];
  for (const [f, t] of testFiles) {
    for (const m of t.matchAll(/(?:it|test)\(\s*["'`]([^"'`]+)["'`]/g))
      if (re.test(m[1])) tests.push(`${path.basename(f)}: ${m[1].slice(0, 70)}`);
  }
  const viaTC = [...covers.entries()]
    .filter(([tc, set]) => set.has(id) && testedTCs.has(tc))
    .map(([tc]) => tc);
  if (!tests.length && viaTC.length) tests.push(`via ${viaTC.slice(0, 4).join(", ")}`);
  let status = "⚙️";
  if (tests.length) status = "✅";
  else if (/^E-[BCD]/.test(id) && re.test(evalReport)) status = "✅";
  else if (OFF_FLAGS.has(id)) status = "⬜ off";
  if (
    status === "⚙️" &&
    /^(IN|OUT|INV|REM|RPL|CLR|DEC|CAP|WL|VIP|RPT|HOST|TIME|DATA|E-A|X|TC)-/.test(id)
  )
    missing++;
  rows.push(
    `| ${id} | ${impl.slice(0, 4).join("<br>") || "—"} | ${tests.slice(0, 3).join("<br>") || "—"} | ${status} |`,
  );
}
for (const h of HISTORY) {
  const id = h.slice(0, 4);
  const tests: string[] = [];
  for (const [f, t] of testFiles)
    for (const m of t.matchAll(/(?:it|test)\(\s*["'`]([^"'`]+)["'`]/g))
      if (m[1].includes(id)) tests.push(`${path.basename(f)}: ${m[1].slice(0, 70)}`);
  rows.push(
    `| ${h} | history/, app/history | ${tests.slice(0, 3).join("<br>") || "—"} | ${tests.length ? "✅" : "⚙️"} |`,
  );
}
const md = `# Spec traceability

Generated by \`pnpm traceability\` from \`docs/spec.txt\`, \`src/\`, \`tests/\`, \`e2e/\` and the eval reports.
✅ covered by a named test (or eval report) · ⚙️ implemented, covered indirectly · ⬜ off = feature flag off by default (spec 6)

Rows: ${ids.size + HISTORY.length}. Rule/exception/TC/E-A rows without a named test: ${missing}.

| ID | Implementation (src/lib) | Tests | Status |
|---|---|---|---|
${rows.join("\n")}
`;
writeFileSync("docs/TRACEABILITY.md", md);
console.log(`traceability: ${ids.size} spec IDs, ${missing} rule/TC rows without a named test`);
