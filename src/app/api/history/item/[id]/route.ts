import { getCtx } from "@/lib/runtime";
import { eventDetail, replayFrames, uploadDetail } from "@/lib/history";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "not found" }, { status: 404 });
  const ctx = await getCtx();
  const kind = new URL(req.url).searchParams.get("kind");
  if (kind === "rejected") {
    const d = await uploadDetail(ctx.db, id);
    return d ? json(d) : json({ error: "not found" }, { status: 404 });
  }
  const d = await eventDetail(ctx.db, id);
  if (!d) return json({ error: "not found" }, { status: 404 });
  return json({ ...d, frames: await replayFrames(ctx.db, id) });
}
