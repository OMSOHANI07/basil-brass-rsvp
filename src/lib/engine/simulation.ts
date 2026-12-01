/**
 * Simulation console helpers (F-16, simulation mode only): type a reply as any guest, and fast-forward
 * a simulation event's clock. Never touches events running in gmail mode.
 */
import { and, eq } from "drizzle-orm";
import { addMinutes } from "../clock";
import type { Ctx } from "../context";
import { events, guests, simMailbox } from "../store/schema";
import { eventCtx, tick } from "./scheduler";

export class SimulationOnlyError extends Error {
  constructor() {
    super("This action is only available for simulation-mode events.");
    this.name = "SimulationOnlyError";
  }
}

async function simRun(ctx: Ctx, runId: string) {
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  if (!run) throw new Error("event not found");
  if (run.mailMode !== "simulation" || ctx.transport.mode !== "simulation")
    throw new SimulationOnlyError();
  return run;
}

let seq = 0;

export async function simReply(
  ctx: Ctx,
  runId: string,
  guestId: string,
  text: string,
  opts: { autoReply?: boolean; calendar?: "ACCEPTED" | "DECLINED" | "TENTATIVE" } = {},
) {
  const run = await simRun(ctx, runId);
  const [g] = await ctx.db
    .select()
    .from(guests)
    .where(and(eq(guests.runId, runId), eq(guests.guestId, guestId)));
  if (!g) throw new Error("guest not found");
  const now = eventCtx(ctx, run).clock.now();
  const headers: Record<string, string> = {};
  if (g.inviteMessageId) {
    headers["in-reply-to"] = g.inviteMessageId;
    headers["references"] = g.inviteMessageId;
  }
  if (opts.autoReply) headers["auto-submitted"] = "auto-replied";
  if (opts.calendar)
    headers["x-sim-calendar"] =
      `BEGIN:VCALENDAR\nMETHOD:REPLY\nBEGIN:VEVENT\nATTENDEE;PARTSTAT=${opts.calendar}:mailto:${g.emailNorm}\nEND:VEVENT\nEND:VCALENDAR`;
  await ctx.db.insert(simMailbox).values({
    messageId: `<sim-${now.getTime()}-${++seq}-${Math.random().toString(36).slice(2, 8)}@guest.basil-brass.test>`,
    fromAddr: g.emailNorm,
    toAddr: ctx.transport.replyAddress(g.replyToken),
    subject: `Re: [${run.eventId}] You're invited: ${run.eventName} - please RSVP`,
    body: text.slice(0, 10_000),
    headers,
    receivedAt: now,
  });
  return tick(ctx, "simulation", runId);
}

/** Next moment something is due for this event (reminder, close), in event-local time. */
async function nextDue(ctx: Ctx, runId: string): Promise<Date | null> {
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  if (!run?.closeAt || run.status !== "ACTIVE") return null;
  const gs = await ctx.db.select().from(guests).where(eq(guests.runId, runId));
  let best = run.closeAt;
  for (const g of gs) {
    if (
      g.state === "INVITED" &&
      !g.firstReplyAt &&
      !g.suppressed &&
      !g.bounced &&
      g.remindersSent < ctx.config.MAX_REMINDERS &&
      g.lastEmailAt
    ) {
      const due = addMinutes(g.lastEmailAt, run.gapMin);
      if (due < best) best = due;
    }
  }
  return best;
}

export async function fastForward(ctx: Ctx, runId: string, minutes: number) {
  const run0 = await simRun(ctx, runId);
  const start = eventCtx(ctx, run0).clock.now();
  const target = addMinutes(start, Math.max(0, Math.min(minutes, 24 * 60)));
  for (let i = 0; i < 60; i++) {
    const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
    const now = eventCtx(ctx, run).clock.now();
    if (now >= target || run.status !== "ACTIVE") break;
    const due = await nextDue(ctx, runId);
    const step = due && due > now && due < target ? due : target;
    const offset = run.clockOffsetMs + (step.getTime() - now.getTime());
    await ctx.db.update(events).set({ clockOffsetMs: offset }).where(eq(events.runId, runId));
    await tick(ctx, "fast-forward", runId);
  }
  const [after] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  return { now: eventCtx(ctx, after).clock.now(), status: after.status };
}
