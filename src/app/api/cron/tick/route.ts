import { timingSafeEqual } from "node:crypto";
import { getCtx } from "@/lib/runtime";
import { tick } from "@/lib/engine/scheduler";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const got = req.headers.get("authorization") ?? "";
  if (!secret) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const have = Buffer.from(got);
  return want.length === have.length && timingSafeEqual(want, have);
}

/** TIME-02 scheduler tick. Machine-to-machine only (Vercel Cron uses GET, cron-job.org/GitHub use POST). */
async function handle(req: Request) {
  if (!authorized(req)) return json({ error: "unauthorized" }, { status: 401 });
  const ctx = await getCtx();
  const stats = await tick(
    ctx,
    req.headers.get("user-agent")?.includes("vercel-cron") ? "vercel-cron" : "cron",
  );
  return json({ ok: true, ...stats });
}
export const GET = handle;
export const POST = handle;
