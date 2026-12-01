import type { Metadata } from "next";
import Link from "next/link";
import { desc } from "drizzle-orm";
import { getCtx } from "@/lib/runtime";
import { events } from "@/lib/store/schema";
import { formatIST } from "@/lib/time";
import { MagneticButton, StateChip } from "@/components/ui";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

export default async function EventsIndex() {
  const ctx = await getCtx();
  const runs = await ctx.db.select().from(events).orderBy(desc(events.uploadedAt)).limit(24);
  const active = runs.filter((r) => r.status === "ACTIVE");
  const recent = runs.filter((r) => r.status !== "ACTIVE").slice(0, 6);
  return (
    <div className="mx-auto max-w-6xl px-6 pt-14">
      <div className="eyebrow">Live service</div>
      <h1 className="font-display mt-2 text-5xl">Tonight&rsquo;s evenings</h1>
      {active.length === 0 ? (
        <div className="panel mt-10 rounded-3xl p-12 text-center">
          <p className="font-display text-3xl">No evening is in service right now.</p>
          <p className="mt-2 text-ink-soft">Upload a guest list to open RSVPs.</p>
          <div className="mt-6">
            <MagneticButton href="/upload">Upload a guest list</MagneticButton>
          </div>
        </div>
      ) : (
        <ul className="mt-10 grid gap-5 md:grid-cols-2">
          {active.map((r) => (
            <li key={r.runId}>
              <Link
                href={`/events/${r.runId}`}
                className="glass block rounded-3xl p-7 transition hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between">
                  <span className="eyebrow">{r.eventId}</span>
                  <StateChip state="ACTIVE" pulse />
                </div>
                <div className="font-display mt-2 text-3xl">{r.eventName}</div>
                <div className="mt-2 text-sm text-ink-soft">
                  Closes {r.closeAt ? formatIST(r.closeAt) : "—"}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {recent.length > 0 && (
        <>
          <h2 className="font-display mt-16 text-3xl">Recently closed</h2>
          <ul className="mt-6 divide-y divide-[var(--hairline)] rounded-3xl border border-[var(--hairline)]">
            {recent.map((r) => (
              <li key={r.runId}>
                <Link
                  href={`/events/${r.runId}`}
                  className="flex items-center justify-between gap-4 px-6 py-4 hover:bg-[var(--hairline)]"
                >
                  <span>
                    <span className="tnum mr-3 text-sm text-ink-faint">{r.eventId}</span>
                    {r.eventName}
                  </span>
                  <span className="text-sm text-ink-soft">
                    {r.closedAt ? formatIST(r.closedAt) : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
