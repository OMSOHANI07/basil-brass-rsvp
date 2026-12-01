import { eq } from "drizzle-orm";
import { getCtx } from "@/lib/runtime";
import { reportCsvRows } from "@/lib/history";
import { reportCsv } from "@/lib/report/final";
import { events } from "@/lib/store/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** F-07: ?format=txt (exact report text) or ?format=csv. */
export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(runId)) return new Response("not found", { status: 404 });
  const ctx = await getCtx();
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  if (!run?.reportText) return new Response("The final report is not ready yet.", { status: 404 });
  const format = new URL(req.url).searchParams.get("format") ?? "txt";
  if (format === "csv") {
    return new Response(reportCsv(await reportCsvRows(ctx.db, runId)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${run.eventId}_final.csv"`,
      },
    });
  }
  return new Response(run.reportText, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${run.eventId}_final_headcount.txt"`,
    },
  });
}
