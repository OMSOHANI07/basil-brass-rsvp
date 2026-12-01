import { getCtx } from "@/lib/runtime";
import { auditCsv } from "@/lib/history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** F-29 audit export (CSV). */
export async function GET(_req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(runId)) return new Response("not found", { status: 404 });
  const ctx = await getCtx();
  return new Response(await auditCsv(ctx.db, runId), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="audit_${runId.slice(0, 8)}.csv"`,
    },
  });
}
