/**
 * Upload flow (spec 3.2 [1]-[2], IN-01..IN-16, D-14, D-26): parse -> validate (all-or-nothing) ->
 * record the attempt -> either reject (one host email if the host email is valid, else errors in the response)
 * or create the event + guests and send the invitations (T0).
 * Rejected uploads never create an events row and never email a guest.
 */
import { eq } from "drizzle-orm";
import type { Ctx } from "../context";
import { addMinutes } from "../clock";
import { send } from "../mail/guard";
import { rejectionEmail } from "../mail/templates";
import { makeToken } from "../mail/token";
import { FileTypeError, parseWorkbook } from "../roster/parser";
import {
  formatError,
  validateRoster,
  type ValidationError,
  type ValidationWarning,
} from "../roster/validator";
import { audit, events, guests, uploads } from "../store/schema";
import { sendInvites } from "./scheduler";
import { maskEmail } from "../history";

export type UploadResponse =
  | {
      ok: true;
      uploadId: string;
      runId: string;
      eventId: string;
      eventName: string;
      guests: number;
      warnings: ValidationWarning[];
      timeline: { t0: string; reminders: string[]; closeAt: string };
      invitesSent: number;
      /** F-15 preview (dry run): event details and masked roster. */
      preview?: {
        capacity: number;
        hostEmail: string;
        gapMin: number;
        gapDefaulted: boolean;
        windowMin: number;
        guests: { guestId: string; name: string; email: string; vip: boolean }[];
      };
    }
  | {
      ok: false;
      uploadId: string;
      errors: ValidationError[];
      errorLines: string[];
      warnings: ValidationWarning[];
      hostNotified: boolean;
      message: string;
    };

export type UploadInput = {
  bytes: Uint8Array;
  filename: string;
  ipHash?: string | null;
  dryRun?: boolean;
};

/** Planned timeline from T0 (REM-02, REM-04, D-22). */
export function plannedTimeline(t0: Date, gapMin: number, windowMin: number) {
  const closeAt = addMinutes(t0, windowMin);
  const reminders: Date[] = [];
  for (let k = 1; k <= 2; k++) {
    const due = addMinutes(t0, k * gapMin);
    if (due < closeAt) reminders.push(due);
  }
  return { t0, reminders, closeAt };
}

export async function handleUpload(ctx: Ctx, input: UploadInput): Promise<UploadResponse> {
  const now = ctx.clock.now();
  let validation;
  try {
    const sheets = await parseWorkbook(input.bytes);
    validation = validateRoster(sheets, ctx.config);
  } catch (e) {
    if (!(e instanceof FileTypeError)) throw e;
    const err: ValidationError = {
      code: e.code,
      sheet: "Workbook",
      row: null,
      column: null,
      problem: e.message.replace(/\.$/, ""),
      fix: "Download the official template, fill it in and save as .xlsx.",
    };
    if (input.dryRun)
      return {
        ok: false,
        uploadId: "",
        errors: [err],
        errorLines: [formatError(err)],
        warnings: [],
        hostNotified: false,
        message: e.message,
      };
    const [u] = await ctx.db
      .insert(uploads)
      .values({
        filename: input.filename.slice(0, 200),
        sizeBytes: input.bytes.byteLength,
        accepted: false,
        errors: [err],
        warnings: [],
        ipHash: input.ipHash ?? null,
        createdAt: now,
      })
      .returning();
    return {
      ok: false,
      uploadId: u.id,
      errors: [err],
      errorLines: [formatError(err)],
      warnings: [],
      hostNotified: false,
      message: e.message,
    };
  }

  if (!validation.ok) {
    const lines = validation.errors.map(formatError);
    // F-15 preview: validate only; the real (recorded) attempt follows.
    if (input.dryRun)
      return {
        ok: false,
        uploadId: "",
        errors: validation.errors,
        errorLines: lines,
        warnings: validation.warnings,
        hostNotified: false,
        message: "The guest list has problems.",
      };
    const [u] = await ctx.db
      .insert(uploads)
      .values({
        filename: input.filename.slice(0, 200),
        sizeBytes: input.bytes.byteLength,
        eventId: validation.eventId,
        eventName: validation.eventName,
        hostEmail: validation.hostEmail,
        accepted: false,
        errors: validation.errors,
        warnings: validation.warnings,
        guestCount: validation.guestCount,
        ipHash: input.ipHash ?? null,
        createdAt: now,
      })
      .returning();
    let hostNotified = false;
    if (validation.hostEmail) {
      // IN-13: exactly one email, to the host only.
      const r = rejectionEmail(validation.eventId, lines);
      const out = await send(
        ctx,
        {
          kind: "rejection",
          uploadId: u.id,
          eventId: validation.eventId,
          hostEmail: validation.hostEmail,
        },
        {
          to: validation.hostEmail,
          recipient: { kind: "host" },
          type: "REJECTED",
          seq: 1,
          ...r,
        },
      );
      hostNotified = out === "sent";
      await ctx.db.update(uploads).set({ hostNotified }).where(eq(uploads.id, u.id));
    }
    return {
      ok: false,
      uploadId: u.id,
      errors: validation.errors,
      errorLines: lines,
      warnings: validation.warnings,
      hostNotified,
      message: hostNotified
        ? `The guest list was rejected (${validation.errors.length} problem${validation.errors.length === 1 ? "" : "s"}). The host has been emailed the list. No guest was emailed.`
        : `The guest list was rejected (${validation.errors.length} problem${validation.errors.length === 1 ? "" : "s"}). No email was sent to anyone.`,
    };
  }

  const { event: e, guests: gs, warnings } = validation;
  if (input.dryRun) {
    const tl = plannedTimeline(now, e.gapMin, e.windowMin);
    return {
      ok: true,
      uploadId: "",
      runId: "",
      eventId: e.eventId,
      eventName: e.eventName,
      guests: gs.length,
      warnings,
      timeline: {
        t0: tl.t0.toISOString(),
        reminders: tl.reminders.map((d) => d.toISOString()),
        closeAt: tl.closeAt.toISOString(),
      },
      invitesSent: 0,
      preview: {
        capacity: e.capacity,
        hostEmail: maskEmail(e.hostEmail),
        gapMin: e.gapMin,
        gapDefaulted: e.gapDefaulted,
        windowMin: e.windowMin,
        guests: gs.map((g) => ({
          guestId: g.guestId,
          name: g.name,
          email: maskEmail(g.email),
          vip: g.vip,
        })),
      },
    };
  }

  // IN-15 / D-26 / X-21: a second upload for an ACTIVE event_id is rejected (partial unique index).
  const activeRows = await ctx.db
    .select({ runId: events.runId, status: events.status })
    .from(events)
    .where(eq(events.eventId, e.eventId));
  if (activeRows.some((r) => r.status === "ACTIVE")) {
    return rejectActive(ctx, input, e.eventId, e.eventName, e.hostEmail, gs.length, warnings, now);
  }

  let runId: string;
  let uploadId: string;
  try {
    ({ runId, uploadId } = await ctx.db.transaction(async (tx) => {
      const [u] = await tx
        .insert(uploads)
        .values({
          filename: input.filename.slice(0, 200),
          sizeBytes: input.bytes.byteLength,
          eventId: e.eventId,
          eventName: e.eventName,
          hostEmail: e.hostEmail,
          accepted: true,
          errors: [],
          warnings,
          guestCount: gs.length,
          ipHash: input.ipHash ?? null,
          createdAt: now,
        })
        .returning();
      const [row] = await tx
        .insert(events)
        .values({
          eventId: e.eventId,
          eventName: e.eventName,
          capacity: e.capacity,
          hostEmail: e.hostEmail.toLowerCase(),
          gapMin: e.gapMin,
          gapDefaulted: e.gapDefaulted,
          windowMin: e.windowMin,
          status: "ACTIVE",
          mailMode: ctx.transport.mode === "gmail" ? "gmail" : "simulation",
          uploadId: u.id,
          uploadedAt: now,
          warnings,
        })
        .returning();
      await tx.update(uploads).set({ runId: row.runId }).where(eq(uploads.id, u.id));
      await tx.insert(guests).values(
        gs.map((g) => ({
          runId: row.runId,
          guestId: g.guestId,
          rowNo: g.rowNo,
          rosterIndex: g.rosterIndex,
          name: g.name,
          email: g.email,
          emailNorm: g.emailNorm,
          vip: g.vip,
          state: "PENDING",
          replyToken: makeToken(row.runId, g.guestId),
        })),
      );
      await tx
        .insert(audit)
        .values({ runId: row.runId, reason: `UPLOAD accepted: ${gs.length} guests`, at: now });
      return { runId: row.runId, uploadId: u.id };
    }));
  } catch (err) {
    // race on the partial unique index
    if (
      String((err as Error)?.message ?? err).includes("events_active_event_id") ||
      String((err as { cause?: Error })?.cause?.message ?? "").includes("events_active_event_id")
    ) {
      return rejectActive(
        ctx,
        input,
        e.eventId,
        e.eventName,
        e.hostEmail,
        gs.length,
        warnings,
        now,
      );
    }
    throw err;
  }
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  const invitesSent = await sendInvites(ctx, run);
  const [after] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  const tl = plannedTimeline(after.t0!, after.gapMin, after.windowMin);
  return {
    ok: true,
    uploadId,
    runId,
    eventId: e.eventId,
    eventName: e.eventName,
    guests: gs.length,
    warnings,
    timeline: {
      t0: tl.t0.toISOString(),
      reminders: tl.reminders.map((d) => d.toISOString()),
      closeAt: tl.closeAt.toISOString(),
    },
    invitesSent,
  };
}

async function rejectActive(
  ctx: Ctx,
  input: UploadInput,
  eventId: string,
  eventName: string,
  hostEmail: string,
  guestCount: number,
  warnings: ValidationWarning[],
  now: Date,
): Promise<UploadResponse> {
  const err: ValidationError = {
    code: "X-21",
    sheet: "Event",
    row: 2,
    column: "event_id",
    problem: `the event ${eventId} is already running and has not closed yet`,
    fix: "Wait for the current event to close, or use a different event ID. No new invitations were sent.",
  };
  const [u] = await ctx.db
    .insert(uploads)
    .values({
      filename: input.filename.slice(0, 200),
      sizeBytes: input.bytes.byteLength,
      eventId,
      eventName,
      hostEmail,
      accepted: false,
      errors: [err],
      warnings,
      guestCount,
      ipHash: input.ipHash ?? null,
      createdAt: now,
    })
    .returning();
  const lines = [formatError(err)];
  const out = await send(
    ctx,
    { kind: "rejection", uploadId: u.id, eventId, hostEmail },
    {
      to: hostEmail,
      recipient: { kind: "host" },
      type: "REJECTED",
      seq: 1,
      ...rejectionEmail(eventId, lines),
    },
  );
  await ctx.db
    .update(uploads)
    .set({ hostNotified: out === "sent" })
    .where(eq(uploads.id, u.id));
  return {
    ok: false,
    uploadId: u.id,
    errors: [err],
    errorLines: lines,
    warnings,
    hostNotified: out === "sent",
    message: `${eventId} is already running. The second upload was rejected and no invitations were sent.`,
  };
}
