"use client";
import { Check, Copy, Download, Printer } from "lucide-react";
import { useState } from "react";

/** The exact plain-text final report, on an elegant menu card (copy, .txt, .csv, print). */
export function MenuCard({
  eventId,
  eventName,
  report,
  runId,
  closedAt,
}: {
  eventId: string;
  eventName: string;
  report: string;
  runId: string;
  closedAt: string | null;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <div className="mx-auto max-w-xl">
      <article className="panel menu-card relative rounded-[2rem] px-8 py-12 sm:px-14">
        <div className="pointer-events-none absolute inset-3 rounded-[1.6rem] border border-[color-mix(in_srgb,var(--brass-1)_40%,transparent)]" />
        <div className="text-center">
          <div className="eyebrow">Final headcount</div>
          <h1 className="font-display mt-2 text-4xl">{eventName}</h1>
          <div className="tnum mt-1 text-sm text-ink-faint">
            [{eventId}] Final headcount{closedAt ? ` · ${closedAt}` : ""}
          </div>
        </div>
        <div className="brass-line my-8" />
        <pre
          aria-label="Final report text"
          className="tnum overflow-x-auto whitespace-pre font-mono text-[13.5px] leading-7"
        >
          {report}
        </pre>
        <div className="brass-line my-8" />
        <p className="text-center text-xs text-ink-faint">
          Sent once, as plain text, to the host only.
        </p>
      </article>
      <div className="no-print mt-6 flex flex-wrap justify-center gap-2">
        <button
          onClick={copy}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2 text-sm hover:bg-[var(--hairline)]"
        >
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
        </button>
        <a
          href={`/api/events/${runId}/report?format=txt`}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2 text-sm hover:bg-[var(--hairline)]"
        >
          <Download size={15} /> .txt
        </a>
        <a
          href={`/api/events/${runId}/report?format=csv`}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2 text-sm hover:bg-[var(--hairline)]"
        >
          <Download size={15} /> .csv
        </a>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-full border border-[var(--hairline-strong)] px-4 py-2 text-sm hover:bg-[var(--hairline)]"
        >
          <Printer size={15} /> Print
        </button>
      </div>
    </div>
  );
}
