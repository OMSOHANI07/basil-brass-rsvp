import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCtx, mailMode } from "@/lib/runtime";
import { activeEvents } from "@/lib/history/dashboard";
import { SimulationClient } from "./SimulationClient";

export const metadata: Metadata = { title: "Simulation console" };
export const dynamic = "force-dynamic";

export default async function SimulationPage({
  searchParams,
}: {
  searchParams: Promise<{ run?: string }>;
}) {
  if (mailMode() !== "simulation") notFound();
  const { run } = await searchParams;
  const ctx = await getCtx();
  const list = (await activeEvents(ctx)).filter((e) => e.mailMode === "simulation");
  return (
    <div className="mx-auto max-w-6xl px-4 pt-14 sm:px-6">
      <div className="eyebrow">Rehearsal</div>
      <h1 className="font-display mt-2 text-5xl">Simulation console</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Reply as any guest — in English, Hindi, Marathi or Hinglish — and watch Gemini read it and
        the evening respond. Fast-forward moves this simulated evening&rsquo;s clock only; real
        events are never affected.
      </p>
      <SimulationClient
        events={list.map((e) => ({ runId: e.runId, label: `${e.eventId} · ${e.eventName}` }))}
        initialRun={run && list.some((e) => e.runId === run) ? run : (list[0]?.runId ?? null)}
      />
    </div>
  );
}
