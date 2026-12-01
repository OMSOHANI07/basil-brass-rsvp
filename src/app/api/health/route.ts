import { loadConfig } from "@/lib/config";
import { emailMisconfigured, mailMode } from "@/lib/runtime";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Non-secret status: which mail mode is active and which spec features are on. */
export async function GET() {
  const flags = loadConfig().flags;
  return json({
    ok: true,
    mailMode: mailMode(),
    emailConfigured: !emailMisconfigured(),
    features: Object.entries(flags)
      .filter(([, on]) => on)
      .map(([k]) => k),
  });
}
