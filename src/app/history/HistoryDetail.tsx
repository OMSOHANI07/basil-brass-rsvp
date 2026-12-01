"use client";
import * as Slider from "@radix-ui/react-slider";
import * as Tabs from "@radix-ui/react-tabs";
import { motion } from "framer-motion";
import { Download, Pause, Play, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MenuCard } from "@/components/MenuCard";
import { SeatingChart, type SeatGuest } from "@/components/SeatingChart";
import { CountdownRing, Skeleton, StateChip, VipBadge } from "@/components/ui";
import type { ReplayFrame } from "@/lib/history";
import { formatIST, formatISTTime } from "@/lib/time";

type EventDetail = {
  run: {
    runId: string;
    eventId: string;
    eventName: string;
    capacity: number;
    status: string;
    t0: string | null;
    closeAt: string | null;
    reportText: string | null;
    reportSentAt: string | null;
    uploadedAt: string;
    finalizedAt: string | null;
    hostEmail: string;
  };
  guests: {
    guestId: string;
    name: string;
    email: string;
    vip: boolean;
    finalStatus: string | null;
    state: string;
    seated: number | null;
    plusOnes: number | null;
    waitlistedPlusOnes: number | null;
    replyTime: string | null;
  }[];
  outbound: {
    id: number;
    type: string;
    guestId: string;
    toAddr: string;
    subject: string;
    body: string;
    status: string;
    sentAt: string | null;
  }[];
  inbound: {
    id: number;
    guestId: string | null;
    fromAddr: string;
    receivedAt: string;
    subject: string;
    text: string;
    kind: string;
    classification: unknown;
  }[];
  notices: { id: number; topic: string; body: string; sentAt: string | null }[];
  audit: {
    id: number;
    at: string;
    guestId: string | null;
    fromState: string | null;
    toState: string | null;
    reason: string;
  }[];
  frames: ReplayFrame[];
};
type UploadDetail = {
  upload: {
    id: string;
    filename: string;
    eventId: string | null;
    eventName: string | null;
    hostEmail: string;
    createdAt: string;
    errors: {
      sheet: string;
      row: number | null;
      column: string | null;
      problem: string;
      fix: string;
    }[];
    hostNotified: boolean;
  };
  guestEmails: number;
  hostEmails: { subject: string; body: string; sentAt: string }[];
};

function Replay({ d }: { d: EventDetail }) {
  const start = Date.parse(d.run.t0 ?? d.run.uploadedAt);
  const end = Math.max(
    Date.parse(d.run.reportSentAt ?? d.run.closeAt ?? d.run.uploadedAt),
    ...d.frames.map((f) => Date.parse(f.at)),
  );
  const [t, setT] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const raf = useRef<number>(0);
  const last = useRef<number>(0);
  useEffect(() => {
    if (!playing) return;
    const step = (now: number) => {
      const dt = last.current ? now - last.current : 0;
      last.current = now;
      setT((prev) => {
        const next = prev + dt * speed;
        if (next >= end) {
          setPlaying(false);
          return end;
        }
        return next;
      });
      raf.current = requestAnimationFrame(step);
    };
    last.current = 0;
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, speed, end]);

  const shown = useMemo(() => d.frames.filter((f) => Date.parse(f.at) <= t), [d.frames, t]);
  const guests: SeatGuest[] = useMemo(() => {
    const finalized = shown.some((f) => f.kind === "close");
    return d.guests.map((g) => {
      const mine = shown.filter(
        (f) => f.guestId === g.guestId && (f.kind === "state" || f.kind === "close"),
      );
      const lastF = mine[mine.length - 1];
      const st = lastF?.state ?? "PENDING";
      const display = st === "ATTENDING_INTENT" ? "ATTENDING" : st;
      return {
        guestId: g.guestId,
        name: g.name,
        vip: g.vip,
        display,
        plusOnes:
          lastF?.kind === "close"
            ? g.plusOnes
            : lastF && st === "ATTENDING_INTENT"
              ? Math.max(0, (lastF.seats ?? 1) - 1)
              : g.plusOnes,
        seated: finalized ? (lastF?.seats ?? 0) : null,
        waitlistedPlusOnes: finalized ? g.waitlistedPlusOnes : null,
        replyTime: g.replyTime,
        finalStatus: finalized ? (lastF?.state ?? null) : null,
      };
    });
  }, [shown, d.guests]);
  const finalized = shown.some((f) => f.kind === "close");
  const recent = shown.slice(-6).reverse();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <button
          onClick={() => (t >= end ? (setT(start), setPlaying(true)) : setPlaying(!playing))}
          className="grid size-11 place-items-center rounded-full bg-ink text-[var(--base)]"
          aria-label={playing ? "Pause replay" : "Play replay"}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <div className="flex gap-1" role="group" aria-label="Replay speed">
          {[1, 10, 60].map((s) => (
            <button
              key={s}
              onClick={() => setSpeed(s)}
              aria-pressed={speed === s}
              className={`rounded-full px-3 py-1 text-xs ${speed === s ? "bg-[var(--hairline-strong)] text-ink" : "text-ink-soft"}`}
            >
              {s}x
            </button>
          ))}
        </div>
        <Slider.Root
          className="relative flex h-6 min-w-[200px] flex-1 touch-none select-none items-center"
          min={start}
          max={end}
          step={1000}
          value={[t]}
          onValueChange={([v]) => setT(v)}
          aria-label="Replay time"
        >
          <Slider.Track className="relative h-1 grow rounded-full bg-[var(--hairline-strong)]">
            <Slider.Range className="absolute h-full rounded-full bg-[var(--brass-1)]" />
          </Slider.Track>
          <Slider.Thumb className="block size-4 rounded-full border border-[var(--brass-1)] bg-[var(--surface-solid)] shadow" />
        </Slider.Root>
        <span className="tnum text-sm text-ink-soft">{formatISTTime(new Date(t))}</span>
      </div>
      <div className="grid gap-5 lg:grid-cols-[auto_1fr]">
        <div className="flex flex-col items-center gap-3">
          <CountdownRing
            start={d.run.t0}
            end={d.run.closeAt}
            now={new Date(t).toISOString()}
            size={140}
            live={false}
          />
          <ul className="w-56 space-y-1 text-xs" aria-live="polite">
            {recent.map((f, i) => (
              <motion.li
                key={`${f.at}-${i}-${f.label}`}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                className="truncate text-ink-soft"
              >
                <span className="tnum text-ink-faint">{formatISTTime(new Date(f.at))}</span>{" "}
                {f.label}
              </motion.li>
            ))}
          </ul>
        </div>
        <SeatingChart guests={guests} capacity={d.run.capacity} finalized={finalized} />
      </div>
    </div>
  );
}

function EventView({ d }: { d: EventDetail }) {
  const log = [
    ...d.outbound
      .filter((o) => o.status === "SENT")
      .map((o) => ({
        at: o.sentAt!,
        dir: "out",
        who: o.guestId,
        type: o.type,
        subject: o.subject,
        body: o.body,
        addr: o.toAddr,
      })),
    ...d.inbound.map((m) => ({
      at: m.receivedAt,
      dir: "in",
      who: m.guestId ?? "?",
      type: m.kind,
      subject: m.subject,
      body: m.text,
      addr: m.fromAddr,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const escalations = d.outbound.filter((o) => o.type === "ESCALATION" && o.status === "SENT");
  return (
    <div>
      <div className="eyebrow">{d.run.eventId}</div>
      <motion.h2 layoutId={`title-${d.run.runId}`} className="font-display mt-1 text-4xl">
        {d.run.eventName}
      </motion.h2>
      <p className="mt-1 text-sm text-ink-soft">
        Uploaded {formatIST(new Date(d.run.uploadedAt))} · {d.guests.length} guests ·{" "}
        {d.run.capacity} seats · read-only record
      </p>
      <Tabs.Root defaultValue="replay" className="mt-6">
        <Tabs.List
          className="flex flex-wrap gap-1 border-b border-[var(--hairline)] pb-2"
          aria-label="Event record"
        >
          {["replay", "report", "guests", "emails", "notices", "audit"].map((v) => (
            <Tabs.Trigger
              key={v}
              value={v}
              className="rounded-full px-4 py-1.5 text-sm capitalize text-ink-soft data-[state=active]:bg-[var(--hairline-strong)] data-[state=active]:text-ink"
            >
              {v === "replay" ? "Timeline replay" : v}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="replay" className="pt-6">
          <Replay d={d} />
        </Tabs.Content>
        <Tabs.Content value="report" className="pt-6">
          {d.run.reportText ? (
            <MenuCard
              eventId={d.run.eventId}
              eventName={d.run.eventName}
              report={d.run.reportText}
              runId={d.run.runId}
              closedAt={d.run.reportSentAt ? formatIST(new Date(d.run.reportSentAt)) : null}
            />
          ) : (
            <p className="text-ink-soft">
              This evening is still open; the report is written at close.
            </p>
          )}
          {escalations.length > 0 && (
            <div className="mx-auto mt-8 max-w-xl space-y-3">
              <div className="eyebrow">Escalations</div>
              {escalations.map((e) => (
                <div
                  key={e.id}
                  className="rounded-2xl border border-[color-mix(in_srgb,var(--brass-1)_45%,transparent)] p-4 text-sm"
                >
                  <div className="font-medium">{e.subject}</div>
                  <p className="mt-1 whitespace-pre-wrap text-ink-soft">{e.body}</p>
                </div>
              ))}
            </div>
          )}
        </Tabs.Content>
        <Tabs.Content value="guests" className="pt-6">
          <ul className="divide-y divide-[var(--hairline)]">
            {d.guests.map((g) => (
              <li
                key={g.guestId}
                className="grid grid-cols-[64px_1fr_auto] items-center gap-3 py-3 text-sm"
              >
                <span className="tnum text-ink-faint">{g.guestId}</span>
                <span>
                  {g.name} {g.vip && <VipBadge />}{" "}
                  <span className="block text-xs text-ink-faint">{g.email}</span>
                </span>
                <span className="flex items-center gap-2">
                  {g.finalStatus === "ATTENDING" && (
                    <span className="tnum text-ink-soft">{g.seated}</span>
                  )}
                  <StateChip state={g.finalStatus ?? "AWAITING"} />
                </span>
              </li>
            ))}
          </ul>
        </Tabs.Content>
        <Tabs.Content value="emails" className="pt-6">
          <ul className="space-y-2">
            {log.map((l, i) => (
              <li key={i} className="rounded-2xl border border-[var(--hairline)] p-4 text-sm">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="tnum text-xs text-ink-faint">
                      {formatISTTime(new Date(l.at))}
                    </span>
                    <span className={`text-xs ${l.dir === "out" ? "text-ink-soft" : "text-basil"}`}>
                      {l.dir === "out" ? "→" : "←"} {l.type}
                    </span>
                    <span className="font-medium">{l.subject || "(no subject)"}</span>
                    <span className="text-xs text-ink-faint">{l.addr}</span>
                  </summary>
                  <pre className="mt-3 whitespace-pre-wrap font-sans text-ink-soft">{l.body}</pre>
                </details>
              </li>
            ))}
          </ul>
        </Tabs.Content>
        <Tabs.Content value="notices" className="pt-6">
          {d.notices.length ? (
            <ul className="space-y-3">
              {d.notices.map((n) => (
                <li key={n.id} className="rounded-2xl bg-[var(--hairline)] p-4 text-sm">
                  <div className="font-medium">{n.topic}</div>
                  <p className="mt-1 whitespace-pre-wrap text-ink-soft">{n.body}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-soft">No host notices for this evening.</p>
          )}
        </Tabs.Content>
        <Tabs.Content value="audit" className="pt-6">
          <div className="mb-3 flex justify-end">
            <a
              href={`/api/events/${d.run.runId}/audit`}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2 text-sm"
            >
              <Download size={15} /> Audit CSV
            </a>
          </div>
          <div className="max-h-[520px] overflow-auto rounded-2xl border border-[var(--hairline)]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[var(--surface-solid)] text-ink-faint">
                <tr>
                  <th className="px-3 py-2 font-medium">Time</th>
                  <th className="px-3 py-2 font-medium">Guest</th>
                  <th className="px-3 py-2 font-medium">From → to</th>
                  <th className="px-3 py-2 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody>
                {d.audit.map((a) => (
                  <tr key={a.id} className="border-t border-[var(--hairline)]">
                    <td className="tnum px-3 py-2 text-ink-faint">
                      {formatISTTime(new Date(a.at))}
                    </td>
                    <td className="px-3 py-2">{a.guestId ?? "—"}</td>
                    <td className="px-3 py-2 text-ink-soft">
                      {a.fromState && a.toState ? `${a.fromState} → ${a.toState}` : "—"}
                    </td>
                    <td className="px-3 py-2">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

function RejectedView({ d }: { d: UploadDetail }) {
  return (
    <div>
      <div className="eyebrow">{d.upload.eventId ?? "NO-EVENT-ID"} · rejected upload</div>
      <h2 className="font-display mt-1 text-4xl">{d.upload.eventName ?? d.upload.filename}</h2>
      <p className="mt-1 text-sm text-ink-soft">
        {d.upload.filename} · {formatIST(new Date(d.upload.createdAt))}
      </p>
      <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-[var(--basil-soft)] px-4 py-2 text-sm text-basil">
        <ShieldCheck size={16} /> {d.guestEmails} guest emails sent ·{" "}
        {d.upload.hostNotified
          ? "host notified once"
          : "errors shown to the uploader only (no valid host email)"}
      </div>
      <ul className="mt-6 divide-y divide-[var(--hairline)] rounded-2xl border border-[var(--hairline)]">
        {d.upload.errors.map((e, i) => (
          <li key={i} className="grid gap-1 p-4 text-sm sm:grid-cols-[180px_1fr]">
            <span className="tnum text-ink-faint">
              {e.sheet}
              {e.row !== null ? ` · row ${e.row}` : ""}
              {e.column ? ` · ${e.column}` : ""}
            </span>
            <span>
              <span className="font-medium">
                {e.problem.charAt(0).toUpperCase() + e.problem.slice(1)}.
              </span>{" "}
              <span className="text-ink-soft">{e.fix}</span>
            </span>
          </li>
        ))}
      </ul>
      {d.hostEmails.map((h, i) => (
        <details key={i} className="mt-4 rounded-2xl border border-[var(--hairline)] p-4 text-sm">
          <summary className="cursor-pointer">{h.subject}</summary>
          <pre className="mt-3 whitespace-pre-wrap font-sans text-ink-soft">{h.body}</pre>
        </details>
      ))}
    </div>
  );
}

export function HistoryDetail({ id, kind }: { id: string; kind: string }) {
  const [d, setD] = useState<EventDetail | UploadDetail | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    fetch(`/api/history/item/${id}?kind=${kind}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setD)
      .catch(() => setErr(true));
  }, [id, kind]);
  if (err)
    return <p className="py-10 text-center text-ink-soft">This record could not be found.</p>;
  if (!d)
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-72" />
      </div>
    );
  return "upload" in d ? <RejectedView d={d} /> : <EventView d={d} />;
}
