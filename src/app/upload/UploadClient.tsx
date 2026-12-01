"use client";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { MagneticButton, StateChip, VipBadge } from "@/components/ui";
import { formatIST } from "@/lib/time";
import type { UploadResponse } from "@/lib/engine/upload";

type Phase = "idle" | "checking" | "preview" | "starting" | "rejected" | "error";

function groupBySheet(errors: Extract<UploadResponse, { ok: false }>["errors"]) {
  const out = new Map<string, typeof errors>();
  for (const e of errors) out.set(e.sheet, [...(out.get(e.sheet) ?? []), e]);
  return [...out.entries()];
}

export function UploadClient() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<UploadResponse | null>(null);
  const [message, setMessage] = useState<string>("");
  const [drag, setDrag] = useState(false);

  const post = async (f: File, preview: boolean) => {
    const fd = new FormData();
    fd.append("file", f);
    const res = await fetch(`/api/upload${preview ? "?preview=1" : ""}`, {
      method: "POST",
      body: fd,
    });
    const body = (await res.json()) as UploadResponse & { message?: string };
    if (res.status === 429 || res.status === 413 || res.status === 400 || res.status === 503)
      throw new Error(body.message ?? "Upload failed");
    return body;
  };

  const check = useCallback(async (f: File) => {
    setFile(f);
    setPhase("checking");
    setMessage("");
    try {
      const r = await post(f, true);
      if (r.ok) {
        setResult(r);
        setPhase("preview");
      } else {
        // Record the rejected upload (History) and notify the host if possible (IN-13). Guests are never emailed.
        const real = await post(f, false);
        setResult(real);
        setPhase("rejected");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
      setPhase("error");
    }
  }, []);

  const begin = async () => {
    if (!file) return;
    setPhase("starting");
    try {
      const r = await post(file, false);
      setResult(r);
      if (r.ok) router.push(`/events/${r.runId}?started=1`);
      else setPhase("rejected");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
      setPhase("error");
    }
  };

  const reset = () => {
    setFile(null);
    setResult(null);
    setPhase("idle");
    if (input.current) input.current.value = "";
  };

  return (
    <div className="space-y-10">
      <motion.label
        htmlFor="roster"
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) check(f);
        }}
        animate={reduce ? undefined : { rotate: drag ? -0.6 : 0, scale: drag ? 1.01 : 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 18 }}
        className={`panel relative mx-auto block max-w-2xl cursor-pointer rounded-[1.6rem] px-8 py-14 text-center transition-colors ${drag ? "border-[var(--brass-1)]" : ""}`}
      >
        <div className="pointer-events-none absolute inset-3 rounded-[1.2rem] border border-dashed border-[color-mix(in_srgb,var(--brass-1)_55%,transparent)]" />
        <div className="eyebrow">Place card</div>
        <div className="font-display mt-3 text-4xl">
          {file ? file.name : "Drop the guest list here"}
        </div>
        <p className="mt-3 text-ink-soft">
          {phase === "checking"
            ? "Checking every cell…"
            : "or click to choose the .xlsx file (official template, sheets Guests and Event)"}
        </p>
        <div className="mt-6 flex justify-center">
          {phase === "checking" || phase === "starting" ? (
            <Loader2 className="animate-spin text-brass" />
          ) : (
            <FileSpreadsheet className="text-brass" strokeWidth={1.3} size={30} />
          )}
        </div>
        <input
          id="roster"
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) check(f);
          }}
        />
      </motion.label>
      <div className="flex justify-center">
        <a
          href="/api/template"
          className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline"
        >
          <Download size={15} /> Download the official template
        </a>
      </div>

      <AnimatePresence mode="wait">
        {phase === "error" && (
          <motion.div
            key="err"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="alert"
            className="panel mx-auto max-w-2xl rounded-3xl p-6 text-center"
          >
            <p className="text-burgundy">{message}</p>
            <button onClick={reset} className="mt-4 text-sm underline">
              Try again
            </button>
          </motion.div>
        )}

        {phase === "rejected" && result && !result.ok && (
          <motion.section
            key="rej"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            aria-live="polite"
            className="panel mx-auto max-w-3xl rounded-3xl p-8"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-1 text-burgundy" size={22} />
              <div>
                <h2 className="font-display text-3xl">The guest list needs a few fixes</h2>
                <p className="mt-1 text-ink-soft">{result.message}</p>
                <p className="mt-1 text-sm text-ink-faint">
                  Nothing was sent to any guest. This attempt is recorded in History.
                </p>
              </div>
            </div>
            <div className="brass-line my-6" />
            {groupBySheet(result.errors).map(([sheet, errs]) => (
              <div key={sheet} className="mb-5">
                <div className="eyebrow mb-2">
                  {sheet === "Workbook" ? "Workbook" : `${sheet} sheet`}
                </div>
                <ul className="divide-y divide-[var(--hairline)] rounded-2xl border border-[var(--hairline)]">
                  {errs.map((e, i) => (
                    <li key={i} className="grid gap-1 p-4 sm:grid-cols-[110px_1fr]">
                      <span className="tnum text-sm text-ink-faint">
                        {e.row !== null ? `Row ${e.row}` : "—"}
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
              </div>
            ))}
            <MagneticButton variant="ghost" onClick={reset}>
              <RotateCcw size={15} /> Upload a corrected file
            </MagneticButton>
          </motion.section>
        )}

        {(phase === "preview" || phase === "starting") && result?.ok && result.preview && (
          <motion.section
            key="prev"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="space-y-6"
          >
            <div className="panel menu-card mx-auto max-w-4xl rounded-[2rem] p-8 sm:p-10">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="eyebrow">{result.eventId}</div>
                  <h2 className="font-display mt-1 text-4xl">{result.eventName}</h2>
                  <p className="mt-2 text-ink-soft">
                    {result.guests} guests · {result.preview.capacity} seats · report to{" "}
                    {result.preview.hostEmail}
                  </p>
                </div>
                <span className="inline-flex items-center gap-2 text-sm text-basil">
                  <CheckCircle2 size={18} /> Every cell checks out
                </span>
              </div>
              <div className="brass-line my-8" />
              <div className="grid gap-4 sm:grid-cols-4">
                {[
                  { k: "Invitations (T0)", v: result.timeline.t0 },
                  { k: "Reminder 1", v: result.timeline.reminders[0] },
                  { k: "Reminder 2", v: result.timeline.reminders[1] },
                  { k: "RSVPs close", v: result.timeline.closeAt },
                ].map((x) => (
                  <div key={x.k} className="rounded-2xl border border-[var(--hairline)] p-4">
                    <div className="eyebrow !text-[10px]">{x.k}</div>
                    <div className="tnum mt-1 text-sm">
                      {x.v ? formatIST(new Date(x.v)) : "Not possible in this window"}
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-ink-faint">
                If you begin now. Reminders every {result.preview.gapMin} min
                {result.preview.gapDefaulted ? " (default)" : ""}; window {result.preview.windowMin}{" "}
                min.
              </p>
              {result.warnings.length > 0 && (
                <ul className="mt-6 space-y-2" aria-label="Warnings">
                  {result.warnings.map((w, i) => (
                    <li
                      key={i}
                      className="flex gap-2 rounded-2xl bg-[color-mix(in_srgb,var(--brass-2)_18%,transparent)] px-4 py-3 text-sm"
                    >
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-brass-text" />{" "}
                      {w.message}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <MagneticButton onClick={begin} disabled={phase === "starting"}>
                  {phase === "starting" ? <Loader2 className="animate-spin" size={16} /> : null}{" "}
                  Begin RSVPs
                </MagneticButton>
                <MagneticButton variant="ghost" onClick={reset}>
                  Choose another file
                </MagneticButton>
              </div>
            </div>
            <div className="panel mx-auto max-w-4xl overflow-hidden rounded-3xl">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Guests to be invited</caption>
                <thead className="text-xs uppercase tracking-wider text-ink-faint">
                  <tr>
                    <th className="px-5 py-3 font-medium">ID</th>
                    <th className="px-5 py-3 font-medium">Guest</th>
                    <th className="hidden px-5 py-3 font-medium sm:table-cell">Email</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {result.preview.guests.map((g, i) => (
                    <motion.tr
                      key={g.guestId}
                      initial={reduce ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: Math.min(i * 0.02, 0.6) }}
                      className="border-t border-[var(--hairline)]"
                    >
                      <td className="tnum px-5 py-3 text-ink-soft">{g.guestId}</td>
                      <td className="px-5 py-3">
                        <span className="mr-2">{g.name}</span>
                        {g.vip && <VipBadge />}
                      </td>
                      <td className="hidden px-5 py-3 text-ink-soft sm:table-cell">{g.email}</td>
                      <td className="px-5 py-3">
                        <StateChip state="PENDING" />
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
