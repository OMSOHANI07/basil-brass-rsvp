"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import {
  AlertOctagon,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Crown,
  FileText,
  PauseCircle,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SeatingChart } from "@/components/SeatingChart";
import {
  CountdownRing,
  Gauge,
  RollingNumber,
  Skeleton,
  StateChip,
  VipBadge,
} from "@/components/ui";
import type { DashboardData } from "@/lib/history/dashboard";
import { formatIST, formatISTShort, formatISTTime } from "@/lib/time";

const FILTERS = [
  "All",
  "Attending",
  "Unclear",
  "Awaiting",
  "Declined",
  "Waitlisted",
  "VIP",
] as const;

export function useDashboard(runId: string, initial: DashboardData | null) {
  const [data, setData] = useState<DashboardData | null>(initial);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/events/${runId}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const d = (await r.json()) as DashboardData;
        if (alive) {
          setData(d);
          setError(false);
        }
      } catch {
        if (alive) setError(true);
      }
    };
    load();
    const id = setInterval(load, 6000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [runId]);
  return { data, setData, error };
}

type Activity = DashboardData["activity"][number];

export function EmailDialog({ item, onClose }: { item: Activity | null; onClose: () => void }) {
  return (
    <Dialog.Root open={!!item} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/30 backdrop-blur-sm" />
        <Dialog.Content className="panel fixed left-1/2 top-1/2 z-[90] max-h-[85dvh] w-[min(680px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl p-7 focus:outline-none">
          {item && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="eyebrow">
                    {item.dir === "out" ? `Sent · ${item.type}` : `Received · ${item.type}`}
                  </div>
                  <Dialog.Title className="font-display mt-1 text-2xl leading-tight">
                    {item.subject || "(no subject)"}
                  </Dialog.Title>
                  <Dialog.Description className="mt-1 text-sm text-ink-soft">
                    {item.dir === "out" ? "To" : "From"} {item.to} · {formatIST(new Date(item.at))}
                  </Dialog.Description>
                </div>
                <Dialog.Close
                  className="grid size-9 place-items-center rounded-full hover:bg-[var(--hairline)]"
                  aria-label="Close"
                >
                  <X size={18} />
                </Dialog.Close>
              </div>
              <div className="brass-line my-5" />
              <pre className="whitespace-pre-wrap break-words font-sans text-[15px] leading-relaxed">
                {item.body || "(empty)"}
              </pre>
              {"classification" in item && item.classification ? (
                <details className="mt-5 rounded-2xl border border-[var(--hairline)] p-4 text-sm">
                  <summary className="cursor-pointer text-ink-soft">How we read it</summary>
                  <pre className="mt-3 overflow-x-auto text-xs">
                    {JSON.stringify(item.classification, null, 2)}
                  </pre>
                </details>
              ) : null}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DietChart({ diets }: { diets: [string, number][] }) {
  if (!diets.length) return <p className="text-sm text-ink-faint">No confirmed diners yet.</p>;
  const data = diets.map(([label, n]) => ({ label, n }));
  return (
    <div
      style={{ height: Math.max(120, data.length * 34) }}
      role="img"
      aria-label={`Dietary breakdown: ${diets.map(([l, n]) => `${l} ${n}`).join(", ")}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24, top: 4, bottom: 4 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="label"
            width={118}
            tick={{ fill: "var(--ink-soft)", fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            cursor={{ fill: "var(--hairline)" }}
            contentStyle={{
              background: "var(--surface-solid)",
              border: "1px solid var(--hairline)",
              borderRadius: 12,
              color: "var(--ink)",
            }}
          />
          <Bar dataKey="n" name="People" fill="var(--basil)" radius={[0, 8, 8, 0]} barSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ActivityFeed({ items, onOpen }: { items: Activity[]; onOpen: (a: Activity) => void }) {
  if (!items.length) return <p className="text-sm text-ink-faint">Nothing yet.</p>;
  return (
    <ul className="max-h-[460px] space-y-1 overflow-y-auto pr-1">
      <AnimatePresence initial={false}>
        {items.map((a) => (
          <motion.li
            key={a.id}
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <button
              onClick={() => onOpen(a)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-[var(--hairline)]"
            >
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-full ${a.dir === "out" ? "bg-[var(--hairline)] text-ink-soft" : "bg-[var(--basil-soft)] text-basil"}`}
              >
                {a.dir === "out" ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{a.subject || "(no subject)"}</span>
                <span className="block text-xs text-ink-faint">
                  {a.type} · {a.guestId === "HOST" ? "host" : a.guestId}
                </span>
              </span>
              <span className="tnum shrink-0 text-xs text-ink-faint">
                {formatISTTime(new Date(a.at))}
              </span>
            </button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

export function DashboardClient({
  runId,
  initial,
}: {
  runId: string;
  initial: DashboardData | null;
}) {
  const { data, error } = useDashboard(runId, initial);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const [open, setOpen] = useState<Activity | null>(null);
  const reduce = useReducedMotion();

  const guests = useMemo(() => {
    if (!data) return [];
    return data.guests.filter((g) => {
      if (filter === "All") return true;
      if (filter === "VIP") return g.vip;
      if (filter === "Awaiting") return ["AWAITING", "PENDING", "NO_REPLY"].includes(g.display);
      return g.display === filter.toUpperCase();
    });
  }, [data, filter]);

  if (!data) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-6 pt-14" aria-busy="true">
        {error ? (
          <p className="panel rounded-3xl p-10 text-center">
            We could not load this evening. It may not exist.
          </p>
        ) : null}
        <Skeleton className="h-12 w-72" />
        <div className="grid gap-6 md:grid-cols-3">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }
  const r = data.run;
  const closed = r.status === "CLOSED";
  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="eyebrow">{r.eventId}</span>
            <StateChip state={closed ? "CLOSED" : "ACTIVE"} pulse={!closed} />
            {r.mailMode === "simulation" && (
              <span className="rounded-full border border-[var(--hairline-strong)] px-2.5 py-0.5 text-xs text-ink-soft">
                Simulation
              </span>
            )}
          </div>
          <h1 className="font-display mt-2 text-5xl">{r.eventName}</h1>
          <p className="mt-1 text-sm text-ink-soft">
            Invitations {r.t0 ? formatIST(new Date(r.t0)) : "—"} · closes{" "}
            {r.closeAt ? formatIST(new Date(r.closeAt)) : "—"} · report to {r.hostEmail}
          </p>
        </div>
        <div className="flex gap-2">
          {r.finalized && (
            <Link
              href={`/events/${runId}/report`}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm text-[var(--base)]"
            >
              <FileText size={15} /> Final report
            </Link>
          )}
          {r.mailMode === "simulation" && !closed && (
            <Link
              href={`/simulation?run=${runId}`}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-5 py-2.5 text-sm"
            >
              Reply as a guest
            </Link>
          )}
        </div>
      </header>

      {(r.pausedReason || r.operatorAlert) && (
        <div role="alert" className="mt-6 space-y-2">
          {r.pausedReason && (
            <div className="flex items-center gap-2 rounded-2xl bg-[color-mix(in_srgb,var(--brass-2)_22%,transparent)] px-4 py-3 text-sm">
              <PauseCircle size={16} /> Sending to guests is paused: {r.pausedReason}. Nothing is
              dropped; it resumes automatically.
            </div>
          )}
          {r.operatorAlert && (
            <div className="flex items-center gap-2 rounded-2xl bg-[var(--burgundy-soft)] px-4 py-3 text-sm text-burgundy">
              <AlertOctagon size={16} /> {r.operatorAlert}
            </div>
          )}
        </div>
      )}

      <section className="mt-8 grid gap-5 md:grid-cols-[auto_auto_1fr]">
        <div className="glass grid place-items-center rounded-3xl p-6">
          <CountdownRing start={r.t0} end={r.closeAt} now={data.now} />
          <p className="mt-3 text-center text-xs text-ink-faint">
            {closed
              ? `Report sent ${r.closedAt ? formatISTShort(new Date(r.closedAt)) : ""}`
              : data.nextReminder
                ? `Next reminder ${formatISTTime(new Date(data.nextReminder))}`
                : "No reminders pending"}
          </p>
        </div>
        <div className="glass grid place-items-center rounded-3xl p-6">
          <Gauge
            value={data.headcount}
            max={r.capacity}
            label={closed ? "Final headcount" : "Seats spoken for"}
          />
          <p className="mt-3 text-xs text-ink-faint">
            {closed ? `${r.freeSeats ?? 0} seats free` : `${data.seatsWanted} requested`}
          </p>
        </div>
        <div className="glass grid grid-cols-2 gap-4 rounded-3xl p-6 sm:grid-cols-3">
          {[
            ["Attending", data.counts.attending, "text-basil"],
            ["Declined", data.counts.declined, "text-burgundy"],
            ["Unclear", data.counts.unclear, "text-brass-text"],
            ["Awaiting", data.counts.awaiting, "text-ink-soft"],
            ["Waitlisted", data.counts.waitlisted, "text-champagne-ink dark:text-champagne"],
            ["Replied", data.counts.replied, "text-ink"],
          ].map(([label, n, cls]) => (
            <div key={label as string}>
              <div className={`font-display text-4xl ${cls}`}>
                <RollingNumber value={n as number} />
              </div>
              <div className="text-xs uppercase tracking-wider text-ink-faint">{label}</div>
            </div>
          ))}
          <div className="col-span-full text-xs text-ink-faint">
            {data.emailsSent} emails sent · reply rate{" "}
            {data.counts.total ? Math.round((data.counts.replied / data.counts.total) * 100) : 0}%
          </div>
        </div>
      </section>

      <section className="mt-5 grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <div className="panel rounded-3xl p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-2xl">The room</h2>
            <span className="tnum text-sm text-ink-soft">
              {data.headcount} / {r.capacity} seats
            </span>
          </div>
          <SeatingChart guests={data.guests} capacity={r.capacity} finalized={r.finalized} />
        </div>
        <div className="panel rounded-3xl p-6">
          <h2 className="font-display mb-4 text-2xl">Activity</h2>
          <ActivityFeed items={data.activity} onOpen={setOpen} />
        </div>
      </section>

      <section className="mt-5 grid gap-5 lg:grid-cols-[1.35fr_1fr]">
        <div className="panel rounded-3xl p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-2xl">Guests</h2>
            <div role="tablist" aria-label="Filter guests" className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button
                  key={f}
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={`relative rounded-full px-3 py-1 text-xs transition ${filter === f ? "text-[var(--base)]" : "text-ink-soft hover:text-ink"}`}
                >
                  {filter === f && (
                    <motion.span
                      layoutId="guest-filter"
                      className="absolute inset-0 -z-10 rounded-full bg-ink"
                      transition={{ type: "spring", stiffness: 400, damping: 30 }}
                    />
                  )}
                  {f}
                </button>
              ))}
            </div>
          </div>
          <LayoutGroup>
            <ul className="divide-y divide-[var(--hairline)]">
              <AnimatePresence initial={false}>
                {guests.map((g) => (
                  <motion.li
                    key={g.guestId}
                    layout={!reduce}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="grid grid-cols-[64px_1fr_auto] items-center gap-3 py-3"
                  >
                    <span className="tnum text-sm text-ink-faint">{g.guestId}</span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate">{g.name}</span>
                        {g.vip && <VipBadge />}
                      </span>
                      <span className="block truncate text-xs text-ink-faint">
                        {g.email}
                        {g.display === "ATTENDING" || g.finalStatus === "ATTENDING"
                          ? ` · party of ${r.finalized ? g.seated : 1 + (g.plusOnes ?? 0)}`
                          : ""}
                        {g.waitlistedPlusOnes ? ` · ${g.waitlistedPlusOnes} waitlisted` : ""}
                        {g.suppressed ? " · opted out of email" : ""}
                        {g.bounced ? " · address bounced" : ""}
                        {g.remindersSent
                          ? ` · ${g.remindersSent} reminder${g.remindersSent > 1 ? "s" : ""}`
                          : ""}
                        {g.clarificationSent ? " · asked once" : ""}
                      </span>
                    </span>
                    <motion.span layout="position">
                      <StateChip state={g.display} />
                    </motion.span>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </LayoutGroup>
          {!guests.length && (
            <p className="py-6 text-center text-sm text-ink-faint">No guests in this view.</p>
          )}
        </div>
        <div className="space-y-5">
          <div className="panel rounded-3xl p-6">
            <h2 className="font-display mb-3 text-2xl">Dietary</h2>
            <DietChart diets={data.diets} />
          </div>
          <div className="panel rounded-3xl p-6">
            <h2 className="font-display mb-3 flex items-center gap-2 text-2xl">
              <Crown size={18} className="text-brass" /> Escalations
            </h2>
            {data.escalations.length ? (
              <ul className="space-y-3">
                {data.escalations.map((e, i) => (
                  <li
                    key={i}
                    className="rounded-2xl border border-[color-mix(in_srgb,var(--brass-1)_45%,transparent)] p-4 text-sm"
                  >
                    <div className="font-medium">{e.subject}</div>
                    <p className="mt-1 whitespace-pre-wrap text-ink-soft">{e.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-faint">
                {closed ? "Every VIP replied." : "Silent VIPs are escalated to you at close."}
              </p>
            )}
          </div>
          <div className="panel rounded-3xl p-6">
            <h2 className="font-display mb-3 flex items-center gap-2 text-2xl">
              <Bell size={18} className="text-brass" /> Host notices
            </h2>
            {data.notices.length ? (
              <ul className="max-h-[360px] space-y-3 overflow-y-auto">
                {data.notices.map((n) => (
                  <li key={n.id} className="rounded-2xl bg-[var(--hairline)] p-4 text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">
                        {n.topic.charAt(0).toUpperCase() + n.topic.slice(1)}
                      </span>
                      <span className="tnum shrink-0 text-xs text-ink-faint">
                        {n.sentAt ? `sent ${formatISTTime(new Date(n.sentAt))}` : "queued"}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-ink-soft">{n.body}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-faint">Nothing needs your attention.</p>
            )}
          </div>
        </div>
      </section>
      {r.warnings.length > 0 && (
        <section className="mt-5 rounded-3xl border border-[var(--hairline)] p-6 text-sm text-ink-soft">
          <div className="eyebrow mb-2">Upload warnings</div>
          <ul className="list-disc space-y-1 pl-5">
            {r.warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </section>
      )}
      <EmailDialog item={open} onClose={() => setOpen(null)} />
    </div>
  );
}
