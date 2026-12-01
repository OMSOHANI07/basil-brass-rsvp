/** Runs the Family A checker (E-A01..E-A17) + E-A15 rebuild over every event in a database. Usage: tsx scripts/check-db.ts [--prod] */
import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
if (process.argv.includes("--prod")) process.env.DATABASE_URL = process.env.PROD_DATABASE_URL;

async function main() {
  const { getDb } = await import("../src/lib/store/db");
  const { events, uploads } = await import("../src/lib/store/schema");
  const { checkAll, checkRejectedUpload } = await import("../src/lib/evals/hard");
  const { rebuildReport } = await import("../src/lib/engine/close");
  const { eq } = await import("drizzle-orm");
  const db = await getDb();
  let bad = 0;
  for (const r of await db.select().from(events)) {
    const v = await checkAll(db, r.runId);
    const rebuilt = r.reportText ? (await rebuildReport(db, r.runId)) === r.reportText : true;
    console.log(
      `${r.eventId} ${r.runId.slice(0, 8)} ${r.status}: ${v.length} violations${rebuilt ? "" : " + E-A15 MISMATCH"}`,
    );
    for (const x of v) console.log("   ", x.id, x.detail);
    bad += v.length + (rebuilt ? 0 : 1);
  }
  for (const u of await db.select().from(uploads).where(eq(uploads.accepted, false))) {
    const v = await checkRejectedUpload(db, u.id);
    console.log(`rejected upload ${u.id.slice(0, 8)} (${u.eventId}): ${v.length} violations`);
    bad += v.length;
  }
  console.log(bad ? `FAIL ${bad}` : "Family A: all checks pass");
  process.exit(bad ? 1 : 0);
}
main();
