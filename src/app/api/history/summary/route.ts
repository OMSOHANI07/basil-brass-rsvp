import { getCtx } from "@/lib/runtime";
import { historySummary } from "@/lib/history";
import { json, lazyTick } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await getCtx();
  await lazyTick(ctx);
  return json(await historySummary(ctx.db));
}
