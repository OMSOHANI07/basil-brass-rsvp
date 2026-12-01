/** Deletes ALL event data (events, guests, mail logs, uploads, audit...) from a database. Usage: tsx scripts/wipe-db.ts --prod --yes */
import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
if (!process.argv.includes("--yes")) throw new Error("refusing without --yes");
const url = process.argv.includes("--prod")
  ? process.env.PROD_DATABASE_URL
  : process.env.DEV_DATABASE_URL;
async function main() {
  const { Pool, neonConfig } = await import("@neondatabase/serverless");
  const ws = (await import("ws")).default;
  neonConfig.webSocketConstructor = ws;
  const pool = new Pool({ connectionString: url });
  const before = await pool.query(
    "select (select count(*) from events) ev, (select count(*) from uploads) up, (select count(*) from outbound) mails",
  );
  console.log("before", before.rows[0]);
  await pool.query(
    "TRUNCATE uploads, events, guests, outbound, inbound, classifications, audit, notices, ticks, rate_limits, sim_mailbox RESTART IDENTITY",
  );
  const after = await pool.query(
    "select (select count(*) from events) ev, (select count(*) from uploads) up, (select count(*) from outbound) mails",
  );
  console.log("after", after.rows[0]);
  await pool.end();
}
main();
