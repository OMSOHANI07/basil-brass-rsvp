import { getCtx } from "@/lib/runtime";
import { listHistory, type HistoryQuery } from "@/lib/history";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const q: HistoryQuery = {
    q: u.get("q")?.slice(0, 80) ?? undefined,
    status: (u.get("status") as HistoryQuery["status"]) ?? "ALL",
    from: u.get("from") || undefined,
    to: u.get("to") || undefined,
    sort: (u.get("sort") as HistoryQuery["sort"]) ?? "newest",
    offset: Number(u.get("offset") ?? 0) || 0,
    limit: Number(u.get("limit") ?? 12) || 12,
  };
  const ctx = await getCtx();
  return json(await listHistory(ctx.db, q));
}
