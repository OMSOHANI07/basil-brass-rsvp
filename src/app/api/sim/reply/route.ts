import { z } from "zod";
import { getCtx } from "@/lib/runtime";
import { simReply, SimulationOnlyError } from "@/lib/engine/simulation";
import { dashboardData } from "@/lib/history/dashboard";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const Body = z.object({
  runId: z.string().uuid(),
  guestId: z.string().min(1).max(40),
  text: z.string().max(5000),
  autoReply: z.boolean().optional(),
  calendar: z.enum(["ACCEPTED", "DECLINED", "TENTATIVE"]).optional(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid request" }, { status: 400 });
  const ctx = await getCtx();
  try {
    const { runId, guestId, text, autoReply, calendar } = parsed.data;
    await simReply(ctx, runId, guestId, text, { autoReply, calendar });
    return json(await dashboardData(ctx, runId));
  } catch (e) {
    if (e instanceof SimulationOnlyError) return json({ error: e.message }, { status: 403 });
    return json({ error: "could not deliver the reply" }, { status: 400 });
  }
}
