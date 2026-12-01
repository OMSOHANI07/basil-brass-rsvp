"use client";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl px-6 pt-24 text-center">
      <div className="eyebrow">A small mishap</div>
      <h1 className="font-display mt-3 text-5xl">Something spilled.</h1>
      <p className="mt-3 text-ink-soft">
        Nothing was sent twice — every email is guarded. Please try again.
      </p>
      <button
        onClick={reset}
        className="mt-8 rounded-full bg-ink px-6 py-3 text-sm text-[var(--base)]"
      >
        Try again
      </button>
    </div>
  );
}
