import type { Metadata } from "next";
import { UploadClient } from "./UploadClient";

export const metadata: Metadata = { title: "Upload a guest list" };

export default function UploadPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 pt-14">
      <div className="mx-auto mb-12 max-w-2xl text-center">
        <div className="eyebrow">Step one</div>
        <h1 className="font-display mt-3 text-5xl sm:text-6xl">Set the table</h1>
        <p className="mt-4 text-ink-soft">
          One workbook per evening. We validate everything before a single guest hears from us, and
          show you the whole timeline in IST.
        </p>
      </div>
      <UploadClient />
    </div>
  );
}
