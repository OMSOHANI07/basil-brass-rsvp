import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "./schema";
import type { Db } from "./types";

let cached: Promise<Db> | null = null;

/**
 * Production: Neon Postgres via the Pool/WebSocket driver (interactive transactions + advisory locks).
 * Without DATABASE_URL (local dev, CI e2e): PGlite in a local directory with the same migrations.
 */
export function getDb(): Promise<Db> {
  if (cached) return cached;
  cached = (async () => {
    const url = process.env.DATABASE_URL;
    if (url) {
      neonConfig.webSocketConstructor = ws;
      const pool = new Pool({ connectionString: url, max: 5 });
      return drizzle(pool, { schema }) as unknown as Db;
    }
    const { createPgliteDb } = await import("./pglite");
    const { db } = await createPgliteDb(process.env.PGLITE_DIR ?? ".pglite");
    return db;
  })();
  return cached;
}
