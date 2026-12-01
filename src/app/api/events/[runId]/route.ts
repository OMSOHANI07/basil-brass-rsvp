import { after } from "next/server";
import { getCtx } from "@/lib/runtime";
import { dashboardData } from "@/lib/history/dashboard";
import { json, lazyTick } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(runId)) return json({ error: "not found" }, { status: 404 });
  const ctx = await getCtx();
  // scheduler runs after the response, so pages open instantly
  after(() => lazyTick(ctx, runId));
  const data = await dashboardData(ctx, runId);
  if (!data) return json({ error: "not found" }, { status: 404 });
  return json(data);
}
