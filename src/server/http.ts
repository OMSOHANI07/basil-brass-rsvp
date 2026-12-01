import "server-only";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import type { Ctx } from "@/lib/context";
import { tick } from "@/lib/engine/scheduler";
import { events } from "@/lib/store/schema";

export function json(data: unknown, init: ResponseInit = {}) {
  return NextResponse.json(data, {
    ...init,
    headers: { "Cache-Control": "no-store", ...(init.headers ?? {}) },
  });
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim();
}

const lastLazy = new Map<string, number>();

/**
 * "Lazy tick": when someone looks at the dashboard/History, run the scheduler for active events
 * server-side (no secret exposed). Throttled per instance; idempotency makes extra ticks harmless.
 */
export async function lazyTick(ctx: Ctx, runId?: string) {
  const key = runId ?? "*";
  const now = Date.now();
  if (now - (lastLazy.get(key) ?? 0) < 15_000) return;
  lastLazy.set(key, now);
  try {
    if (runId) {
      const [run] = await ctx.db
        .select({ status: events.status })
        .from(events)
        .where(eq(events.runId, runId));
      if (run?.status !== "ACTIVE") return;
    }
    await tick(ctx, "lazy", runId);
  } catch {
    ctx.log.warn("lazy_tick_failed", { runId });
  }
}
