import { after } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getCtx } from "@/lib/runtime";
import { events } from "@/lib/store/schema";
import { formatIST } from "@/lib/time";
import { MenuCard } from "@/components/MenuCard";
import { lazyTick } from "@/server/http";

export const metadata: Metadata = { title: "Final report" };
export const dynamic = "force-dynamic";

export default async function ReportPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(runId)) notFound();
  const ctx = await getCtx();
  // scheduler runs after the response, so pages open instantly
  after(() => lazyTick(ctx, runId));
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  if (!run) notFound();
  return (
    <div className="px-6 pt-14">
      <div className="no-print mx-auto mb-8 max-w-xl">
        <Link href={`/events/${runId}`} className="text-sm text-ink-soft hover:text-ink">
          ← Back to the dashboard
        </Link>
      </div>
      {run.reportText ? (
        <MenuCard
          eventId={run.eventId}
          eventName={run.eventName}
          report={run.reportText}
          runId={runId}
          closedAt={run.reportSentAt ? formatIST(run.reportSentAt) : null}
        />
      ) : (
        <div className="panel mx-auto max-w-xl rounded-3xl p-12 text-center">
          <p className="font-display text-3xl">The menu is still being written.</p>
          <p className="mt-2 text-ink-soft">
            The final headcount is prepared the moment RSVPs close
            {run.closeAt ? ` (${formatIST(run.closeAt)})` : ""}.
          </p>
        </div>
      )}
    </div>
  );
}
