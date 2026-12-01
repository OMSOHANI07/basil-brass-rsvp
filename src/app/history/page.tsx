import type { Metadata } from "next";
import { HistoryClient } from "./HistoryClient";

export const metadata: Metadata = { title: "History" };

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string; kind?: string }>;
}) {
  const { open, kind } = await searchParams;
  return (
    <div className="mx-auto max-w-6xl px-4 pt-14 sm:px-6">
      <div className="eyebrow">The archive</div>
      <h1 className="font-display mt-2 text-5xl sm:text-6xl">Every evening we have served</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        A permanent, read-only record: each event, each rejected upload, every email and every
        decision. Nothing here can be edited or deleted.
      </p>
      <div className="mt-10">
        <HistoryClient
          openId={open && /^[0-9a-f-]{36}$/.test(open) ? open : undefined}
          openKind={kind}
        />
      </div>
    </div>
  );
}
