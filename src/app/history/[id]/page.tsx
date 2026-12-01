import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HistoryDetail } from "../HistoryDetail";

export const metadata: Metadata = { title: "Event record" };

export default async function HistoryItem({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const { id } = await params;
  const { kind } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  return (
    <div className="mx-auto max-w-6xl px-4 pt-14 sm:px-6">
      <Link href="/history" className="text-sm text-ink-soft hover:text-ink">
        ← All evenings
      </Link>
      <div className="panel mt-6 rounded-[2rem] p-6 sm:p-10">
        <HistoryDetail id={id} kind={kind ?? "event"} />
      </div>
    </div>
  );
}
