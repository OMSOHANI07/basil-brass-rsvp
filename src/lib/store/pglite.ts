import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "./schema";
import { migrationStatements } from "./migrations";
import type { Db } from "./types";

/** In-memory (or directory-backed) Postgres with the SAME schema, for tests and local dev. */
export async function createPgliteDb(
  dataDir?: string,
): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new PGlite(dataDir);
  await client.waitReady;
  await client.exec(`CREATE TABLE IF NOT EXISTS __migrations (stmt_hash text primary key)`);
  for (const stmt of migrationStatements()) {
    const hash = String(hashCode(stmt));
    const done = await client.query(`SELECT 1 FROM __migrations WHERE stmt_hash = $1`, [hash]);
    if (done.rows.length) continue;
    await client.exec(stmt);
    await client.query(`INSERT INTO __migrations (stmt_hash) VALUES ($1)`, [hash]);
  }
  const db = drizzle(client, { schema }) as unknown as Db;
  return { db, close: () => client.close() };
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}
