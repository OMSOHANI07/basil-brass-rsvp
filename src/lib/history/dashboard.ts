/** F-04 live host dashboard data (read-only, masked). */
import { and, asc, desc, eq } from "drizzle-orm";
import { addMinutes } from "../clock";
import type { Ctx } from "../context";
import { eventCtx } from "../engine/scheduler";
import { dietCounts, seatedPeopleOf } from "../report/final";
import { classifications, events, guests, inbound, notices, outbound } from "../store/schema";
import { maskEmail, maskText } from "./index";

export type DashboardData = NonNullable<Awaited<ReturnType<typeof dashboardData>>>;

export async function dashboardData(ctx: Ctx, runId: string) {
  const [run] = await ctx.db.select().from(events).where(eq(events.runId, runId));
  if (!run) return null;
  const now = eventCtx(ctx, run).clock.now();
  const gs = await ctx.db
    .select()
    .from(guests)
    .where(eq(guests.runId, runId))
    .orderBy(asc(guests.rosterIndex));
  const out = await ctx.db
    .select()
    .from(outbound)
    .where(eq(outbound.runId, runId))
    .orderBy(desc(outbound.id))
    .limit(400);
  const inb = await ctx.db
    .select()
    .from(inbound)
    .where(eq(inbound.runId, runId))
    .orderBy(desc(inbound.receivedAt))
    .limit(400);
  const cls = await ctx.db.select().from(classifications).where(eq(classifications.runId, runId));
  const nts = await ctx.db
    .select()
    .from(notices)
    .where(eq(notices.runId, runId))
    .orderBy(desc(notices.id));
  const closed = !!run.finalizedAt;

  const display = (g: (typeof gs)[number]) => {
    if (closed) return g.finalStatus ?? "NO_REPLY";
    switch (g.state) {
      case "ATTENDING_INTENT":
        return "ATTENDING";
      case "DECLINED":
      case "OPTED_OUT":
        return "DECLINED";
      case "UNCLEAR_PENDING":
      case "AWAITING_CLARIFICATION":
      case "UNCLEAR_FINAL":
        return "UNCLEAR";
      case "PENDING":
        return "PENDING";
      default:
        return "AWAITING";
    }
  };
  const seatsWanted = gs.reduce(
    (s, g) => s + (g.state === "ATTENDING_INTENT" ? 1 + (g.plusOnes ?? 0) : 0),
    0,
  );
  const headcount = closed
    ? gs.reduce((s, g) => s + (g.finalStatus === "ATTENDING" ? (g.seated ?? 0) : 0), 0)
    : Math.min(seatsWanted, run.capacity);
  const seatedPeople = gs.flatMap((g) =>
    closed
      ? g.finalStatus === "ATTENDING"
        ? seatedPeopleOf(g.people, g.seated ?? 0)
        : []
      : g.state === "ATTENDING_INTENT"
        ? seatedPeopleOf(g.people, 1 + (g.plusOnes ?? 0))
        : [],
  );
  const remindersPlanned = run.t0
    ? [1, 2].map((k) => addMinutes(run.t0!, k * run.gapMin)).filter((d) => d < run.closeAt!)
    : [];
  const nextReminder = gs
    .filter(
      (g) =>
        g.state === "INVITED" &&
        !g.firstReplyAt &&
        !g.suppressed &&
        g.remindersSent < 2 &&
        g.lastEmailAt,
    )
    .map((g) => addMinutes(g.lastEmailAt!, run.gapMin))
    .filter((d) => run.closeAt && d < run.closeAt)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  const activity = [
    ...out
      .filter((o) => o.status === "SENT")
      .map((o) => ({
        id: `o${o.id}`,
        dir: "out" as const,
        at: o.sentAt!.toISOString(),
        guestId: o.guestId,
        type: o.type,
        subject: o.subject,
        to: maskEmail(o.toAddr),
        body: maskText(o.body),
      })),
    ...inb.map((m) => ({
      id: `i${m.id}`,
      dir: "in" as const,
      at: m.receivedAt.toISOString(),
      guestId: m.guestId ?? "?",
      type: m.kind,
      subject: m.subject,
      to: maskEmail(m.fromAddr),
      body: maskText(m.cleanText ?? ""),
      classification: cls.find((c) => c.inboundId === m.id)?.output ?? null,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return {
    run: {
      runId: run.runId,
      eventId: run.eventId,
      eventName: run.eventName,
      capacity: run.capacity,
      hostEmail: maskEmail(run.hostEmail),
      gapMin: run.gapMin,
      windowMin: run.windowMin,
      status: run.status,
      mailMode: run.mailMode,
      uploadedAt: run.uploadedAt.toISOString(),
      t0: run.t0?.toISOString() ?? null,
      closeAt: run.closeAt?.toISOString() ?? null,
      closedAt: run.closedAt?.toISOString() ?? null,
      finalized: closed,
      reportText: run.reportText,
      freeSeats: run.freeSeats,
      warnings: run.warnings as { code: string; message: string }[],
      pausedReason: run.pausedReason,
      operatorAlert: run.operatorAlert,
      llmTokens: run.llmTokens,
      simulated: run.clockOffsetMs !== 0,
    },
    now: now.toISOString(),
    remindersPlanned: remindersPlanned.map((d) => d.toISOString()),
    nextReminder: nextReminder?.toISOString() ?? null,
    headcount,
    seatsWanted,
    guests: gs.map((g) => ({
      guestId: g.guestId,
      name: g.name,
      email: maskEmail(g.email),
      vip: g.vip,
      state: g.state,
      display: display(g),
      finalStatus: g.finalStatus,
      plusOnes: g.plusOnes,
      seated: g.seated,
      waitlistedPlusOnes: g.waitlistedPlusOnes,
      diets: (g.people ?? []).map((p) => p.diet),
      remindersSent: g.remindersSent,
      clarificationSent: g.clarificationSent,
      suppressed: g.suppressed,
      bounced: g.bounced,
      replyTime: g.replyTime?.toISOString() ?? null,
      lastReply: g.lastReplyText ? maskText(g.lastReplyText).slice(0, 300) : null,
    })),
    counts: {
      attending: gs.filter((g) => display(g) === "ATTENDING").length,
      declined: gs.filter((g) => display(g) === "DECLINED").length,
      waitlisted: gs.filter((g) => display(g) === "WAITLISTED").length,
      unclear: gs.filter((g) => display(g) === "UNCLEAR").length,
      awaiting: gs.filter((g) => ["AWAITING", "PENDING", "NO_REPLY"].includes(display(g))).length,
      replied: gs.filter((g) => g.firstReplyAt).length,
      total: gs.length,
    },
    diets: dietCounts(seatedPeople),
    notices: nts.map((n) => ({
      id: n.id,
      topic: n.topic,
      body: maskText(n.body),
      createdAt: n.createdAt.toISOString(),
      sentAt: n.sentAt?.toISOString() ?? null,
    })),
    escalations: out
      .filter((o) => o.type === "ESCALATION" && o.status === "SENT")
      .map((o) => ({
        subject: o.subject,
        body: maskText(o.body),
        sentAt: o.sentAt!.toISOString(),
      })),
    activity: activity.slice(0, 300),
    emailsSent: out.filter((o) => o.status === "SENT").length,
  };
}

export async function activeEvents(ctx: Ctx) {
  return ctx.db
    .select({
      runId: events.runId,
      eventId: events.eventId,
      eventName: events.eventName,
      closeAt: events.closeAt,
      status: events.status,
      mailMode: events.mailMode,
      uploadedAt: events.uploadedAt,
    })
    .from(events)
    .where(and(eq(events.status, "ACTIVE")))
    .orderBy(desc(events.uploadedAt));
}
