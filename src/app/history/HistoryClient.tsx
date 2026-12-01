"use client";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Download, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { MiniGauge, RollingNumber, Skeleton, StateChip } from "@/components/ui";
import type { HistoryCard, HistorySummary } from "@/lib/history";
import { formatIST } from "@/lib/time";
import { HistoryDetail } from "./HistoryDetail";

type Filters = { q: string; status: string; from: string; to: string; sort: string };

function SummaryBar({ s }: { s: HistorySummary | null }) {
  const items: [string, number, number, string][] = s
    ? [
        ["Evenings", s.totalEvents, 0, ""],
        ["Guests handled", s.guestsHandled, 0, ""],
        ["Emails sent", s.emailsSent, 0, ""],
        ["Seats filled", s.seatsFilled, 0, ` / ${s.capacityOffered}`],
        ["Avg reply rate", s.avgReplyRate * 100, 0, "%"],
        ["VIP escalations", s.vipEscalations, 0, ""],
        ["Rejected uploads", s.rejectedUploads, 0, ""],
      ]
    : [];
  return (
    <section
      aria-label="History summary"
      className="glass grid grid-cols-2 gap-6 rounded-3xl p-6 sm:grid-cols-4 lg:grid-cols-7"
    >
      {s
        ? items.map(([label, v, d, suffix]) => (
            <div key={label}>
              <div className="font-display text-3xl">
                <RollingNumber value={v} decimals={d} />
                <span className="text-lg text-ink-faint">{suffix}</span>
              </div>
              <div className="text-[11px] uppercase tracking-wider text-ink-faint">{label}</div>
            </div>
          ))
        : Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-14" />)}
    </section>
  );
}

function DietMini({ diets }: { diets: [string, number][] }) {
  const total = diets.reduce((s, d) => s + d[1], 0);
  if (!total) return <div className="h-1.5 w-full rounded-full bg-[var(--hairline)]" />;
  const palette = [
    "var(--basil)",
    "var(--brass-1)",
    "var(--burgundy)",
    "var(--brass-2)",
    "var(--slate)",
    "var(--champagne)",
  ];
  return (
    <div
      className="flex h-1.5 w-full overflow-hidden rounded-full"
      aria-label={`Dietary: ${diets.map(([l, n]) => `${l} ${n}`).join(", ")}`}
      role="img"
    >
      {diets.map(([l, n], i) => (
        <span
          key={l}
          title={`${l}: ${n}`}
          style={{ width: `${(n / total) * 100}%`, background: palette[i % palette.length] }}
        />
      ))}
    </div>
  );
}

function Card({ c, onOpen }: { c: HistoryCard; onOpen: () => void }) {
  return (
    <motion.button
      layoutId={`card-${c.id}`}
      onClick={onOpen}
      className="panel menu-card group relative w-full rounded-[1.6rem] p-6 text-left transition-shadow hover:shadow-[0_20px_50px_-24px_rgba(176,141,87,0.55)]"
      aria-label={`${c.eventName} ${c.eventId}, ${c.status.toLowerCase()}`}
    >
      <div className="pointer-events-none absolute inset-2 rounded-[1.3rem] border border-[color-mix(in_srgb,var(--brass-1)_22%,transparent)]" />
      <div className="flex items-center justify-between">
        <span className="eyebrow">{c.eventId}</span>
        <StateChip state={c.status} pulse={c.status === "ACTIVE"} />
      </div>
      <motion.div layoutId={`title-${c.id}`} className="font-display mt-2 text-2xl leading-tight">
        {c.eventName}
      </motion.div>
      <div className="tnum mt-1 text-xs text-ink-faint">{formatIST(new Date(c.at))}</div>
      <div className="brass-line my-4 opacity-50" />
      {c.kind === "rejected" ? (
        <p className="text-sm text-burgundy">
          {c.errors} problem{c.errors === 1 ? "" : "s"} found · 0 guest emails sent
        </p>
      ) : (
        <div className="space-y-3 text-sm">
          <MiniGauge value={c.headcount} max={c.capacity} />
          <div className="grid grid-cols-3 gap-2 text-xs text-ink-soft">
            <span>
              <span className="tnum block text-base text-ink">
                {Math.round(c.replyRate * 100)}%
              </span>
              replied
            </span>
            <span>
              <span className="tnum block text-base text-ink">{c.waitlisted}</span>waitlisted
            </span>
            <span>
              <span className="tnum block text-base text-ink">{c.escalations}</span>escalations
            </span>
          </div>
          <DietMini diets={c.diets} />
          <div className="text-xs text-ink-faint">
            {c.minutesToReport !== null
              ? `Upload to final report: ${c.minutesToReport} min`
              : `Closes ${c.closeAt ? formatIST(new Date(c.closeAt)) : "—"}`}
          </div>
        </div>
      )}
    </motion.button>
  );
}

export function HistoryClient({ openId, openKind }: { openId?: string; openKind?: string }) {
  const reduce = useReducedMotion();
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [items, setItems] = useState<HistoryCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState<Filters>({
    q: "",
    status: "ALL",
    from: "",
    to: "",
    sort: "newest",
  });
  const [open, setOpen] = useState<{ id: string; kind: string } | null>(
    openId ? { id: openId, kind: openKind ?? "event" } : null,
  );
  const sentinel = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);

  const load = useCallback(
    async (offset: number) => {
      const id = ++reqId.current;
      setLoading(true);
      const p = new URLSearchParams({ ...filters, offset: String(offset), limit: "12" });
      const r = await fetch(`/api/history?${p}`, { cache: "no-store" });
      const d = (await r.json()) as { items: HistoryCard[]; total: number };
      if (id !== reqId.current) return;
      setItems((prev) => (offset === 0 ? d.items : [...prev, ...d.items]));
      setTotal(d.total);
      setLoading(false);
    },
    [filters],
  );

  useEffect(() => {
    fetch("/api/history/summary", { cache: "no-store" })
      .then((r) => r.json())
      .then(setSummary)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const t = setTimeout(() => load(0), 220);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => {
      if (e[0].isIntersecting && !loading && items.length < total) load(items.length);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [items.length, total, loading, load]);

  const openCard = (c: HistoryCard) => {
    setOpen({ id: c.id, kind: c.kind });
    window.history.pushState(null, "", `/history?open=${c.id}&kind=${c.kind}`);
  };
  const close = () => {
    setOpen(null);
    window.history.pushState(null, "", "/history");
  };
  useEffect(() => {
    const onPop = () => {
      const u = new URL(window.location.href);
      const id = u.searchParams.get("open");
      setOpen(id ? { id, kind: u.searchParams.get("kind") ?? "event" } : null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return (
    <div className="space-y-8">
      <SummaryBar s={summary} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">Search by event name or ID</span>
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input
            value={filters.q}
            onChange={(e) => setFilters({ ...filters, q: e.target.value })}
            placeholder="Search by event name or ID"
            className="w-full rounded-full border border-[var(--hairline-strong)] bg-transparent py-2.5 pl-10 pr-4 text-sm focus:border-[var(--brass-1)] focus:outline-none"
          />
        </label>
        <label className="text-xs text-ink-faint">
          Status
          <select
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
            className="mt-1 block rounded-full border border-[var(--hairline-strong)] bg-transparent px-4 py-2 text-sm text-ink"
          >
            <option value="ALL">All</option>
            <option value="ACTIVE">Active</option>
            <option value="CLOSED">Closed</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </label>
        <label className="text-xs text-ink-faint">
          From
          <input
            type="date"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            className="mt-1 block rounded-full border border-[var(--hairline-strong)] bg-transparent px-4 py-2 text-sm text-ink"
          />
        </label>
        <label className="text-xs text-ink-faint">
          To
          <input
            type="date"
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
            className="mt-1 block rounded-full border border-[var(--hairline-strong)] bg-transparent px-4 py-2 text-sm text-ink"
          />
        </label>
        <label className="text-xs text-ink-faint">
          Sort
          <select
            value={filters.sort}
            onChange={(e) => setFilters({ ...filters, sort: e.target.value })}
            className="mt-1 block rounded-full border border-[var(--hairline-strong)] bg-transparent px-4 py-2 text-sm text-ink"
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="largest">Largest</option>
            <option value="fullest">Fullest</option>
          </select>
        </label>
        <a
          href="/api/history/export"
          className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2.5 text-sm hover:bg-[var(--hairline)]"
        >
          <Download size={15} /> CSV
        </a>
      </div>

      <div className="relative">
        <div
          className="absolute bottom-0 left-[11px] top-0 hidden w-px bg-gradient-to-b from-[var(--brass-1)] via-[var(--hairline-strong)] to-transparent md:block"
          aria-hidden
        />
        <ul className="grid gap-5 md:pl-10 lg:grid-cols-2">
          <AnimatePresence initial={false}>
            {items.map((c, i) => (
              <motion.li
                key={c.id}
                initial={reduce ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{
                  delay: reduce ? 0 : (i % 12) * 0.04,
                  type: "spring",
                  stiffness: 120,
                  damping: 20,
                }}
                className="relative"
              >
                <span
                  className="absolute -left-[34px] top-8 hidden size-2.5 rounded-full bg-[var(--brass-1)] ring-4 ring-[var(--base)] md:block"
                  aria-hidden
                />
                <Card c={c} onOpen={() => openCard(c)} />
              </motion.li>
            ))}
          </AnimatePresence>
          {loading &&
            Array.from({ length: items.length ? 2 : 4 }, (_, i) => (
              <Skeleton key={`s${i}`} className="h-64 rounded-[1.6rem]" />
            ))}
        </ul>
        {!loading && items.length === 0 && (
          <div className="panel rounded-3xl p-12 text-center">
            <p className="font-display text-3xl">No evenings match.</p>
            <p className="mt-2 text-ink-soft">Try a different search or clear the filters.</p>
          </div>
        )}
        <div ref={sentinel} className="h-8" />
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-[75] overflow-y-auto bg-[color-mix(in_srgb,var(--base)_80%,transparent)] backdrop-blur-md"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label="Event detail"
            onKeyDown={(e) => e.key === "Escape" && close()}
          >
            <motion.div
              layoutId={`card-${open.id}`}
              className="panel relative mx-auto my-6 w-[min(1100px,94vw)] rounded-[2rem] p-6 sm:p-10"
              transition={{ type: "spring", stiffness: 160, damping: 24 }}
            >
              <button
                onClick={close}
                autoFocus
                className="absolute right-5 top-5 grid size-10 place-items-center rounded-full hover:bg-[var(--hairline)]"
                aria-label="Close detail"
              >
                <X size={18} />
              </button>
              <HistoryDetail id={open.id} kind={open.kind} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
