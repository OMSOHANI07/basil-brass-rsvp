import { emailMisconfigured, getCtx } from "@/lib/runtime";
import { handleUpload } from "@/lib/engine/upload";
import { hashIp, hitRateLimit } from "@/lib/ratelimit";
import { clientIp, json } from "@/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  const ctx = await getCtx();
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File))
    return json({ ok: false, message: "Attach the guest list as an .xlsx file." }, { status: 400 });
  if (file.size > MAX_BYTES)
    return json(
      {
        ok: false,
        message: "The file is larger than 5 MB. Please upload the guest list template only.",
      },
      { status: 413 },
    );
  const preview = new URL(req.url).searchParams.get("preview") === "1";
  if (!preview && emailMisconfigured()) {
    return json(
      {
        ok: false,
        message:
          "Real email is switched on but the Gmail account is not configured yet (GMAIL_USER / GMAIL_APP_PASSWORD). No event was started and nobody was emailed.",
      },
      { status: 503 },
    );
  }
  const ipHash = hashIp(clientIp(req));
  if (!preview) {
    const rl = await hitRateLimit(
      ctx.db,
      `upload:${ipHash}`,
      ctx.config.UPLOADS_PER_IP_PER_HOUR,
      ctx.clock.now(),
    );
    if (!rl.allowed) {
      return json(
        {
          ok: false,
          message: `Upload limit reached (${ctx.config.UPLOADS_PER_IP_PER_HOUR} per hour). Please try again later.`,
        },
        { status: 429 },
      );
    }
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await handleUpload(ctx, {
    bytes,
    filename: file.name || "upload.xlsx",
    ipHash,
    dryRun: preview,
  });
  return json(result, { status: result.ok ? 200 : 422 });
}
