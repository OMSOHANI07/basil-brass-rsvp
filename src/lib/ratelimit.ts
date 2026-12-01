/** Upload rate limit (public, no-login app): max N uploads per IP per hour, stored in Postgres. */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "./store/types";
import { rateLimits } from "./store/schema";

export function hashIp(ip: string): string {
  return createHash("sha256")
    .update(`${process.env.TOKEN_HMAC_SECRET ?? "bb"}|${ip}`)
    .digest("hex")
    .slice(0, 32);
}

export async function hitRateLimit(
  db: Db,
  key: string,
  limit: number,
  now: Date,
): Promise<{ allowed: boolean; remaining: number }> {
  const windowStart = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning();
  return { allowed: row.count <= limit, remaining: Math.max(0, limit - row.count) };
}
