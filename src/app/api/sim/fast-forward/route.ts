import { z } from "zod";
import { getCtx } from "@/lib/runtime";
import { fastForward, SimulationOnlyError } from "@/lib/engine/simulation";
import { dashboardData } from "@/lib/history/dashboard";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const Body = z.object({ runId: z.string().uuid(), minutes: z.number().min(0.5).max(1440) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid request" }, { status: 400 });
  const ctx = await getCtx();
  try {
    await fastForward(ctx, parsed.data.runId, parsed.data.minutes);
    return json(await dashboardData(ctx, parsed.data.runId));
  } catch (e) {
    if (e instanceof SimulationOnlyError) return json({ error: e.message }, { status: 403 });
    return json({ error: "fast-forward failed" }, { status: 400 });
  }
}
