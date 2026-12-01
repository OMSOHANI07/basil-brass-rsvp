import { getCtx } from "@/lib/runtime";
import { historyCsv } from "@/lib/history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await getCtx();
  return new Response(await historyCsv(ctx.db), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="basil-brass-history.csv"',
    },
  });
}
