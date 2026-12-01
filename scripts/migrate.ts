/** Applies drizzle migrations to DATABASE_URL (Neon) using drizzle's migrator. */
import { readFileSync } from "node:fs";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import ws from "ws";

for (const f of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
    }
  } catch {
    /* optional */
  }
}
const prod = process.argv.includes("--prod");
const url = prod
  ? process.env.PROD_DIRECT_DATABASE_URL
  : process.argv.includes("--dev")
    ? process.env.DEV_DATABASE_URL
    : process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
neonConfig.webSocketConstructor = ws;
async function main() {
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await pool.end();
  console.log("migrations applied");
}
main();
