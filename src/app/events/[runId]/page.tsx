import { after } from "next/server";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/runtime";
import { dashboardData } from "@/lib/history/dashboard";
import { lazyTick } from "@/server/http";
import { DashboardClient } from "./DashboardClient";

export const metadata: Metadata = { title: "Event dashboard" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function EventPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(runId)) notFound();
  const ctx = await getCtx();
  // scheduler runs after the response, so pages open instantly
  after(() => lazyTick(ctx, runId));
  const data = await dashboardData(ctx, runId);
  if (!data) notFound();
  return <DashboardClient runId={runId} initial={JSON.parse(JSON.stringify(data))} />;
}
