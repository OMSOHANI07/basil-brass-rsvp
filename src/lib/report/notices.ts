/**
 * Host notices (HOST-01..HOST-03, D-19): subject "[EV] Notice: <topic>", never "Final headcount" or "ESCALATION".
 * Batched at most once every NOTICE_BATCH_MINUTES during the event; flushed individually at close.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Ctx } from "../context";
import { notices, events } from "../store/schema";
import type { Db, EventRow, NoticeRow } from "../store/types";
import { noticeEmail } from "../mail/templates";
import { send } from "../mail/guard";

export async function addNotice(
  db: Db,
  runId: string,
  topic: string,
  body: string,
  now: Date,
  dedupeKey?: string,
  atClose = false,
): Promise<void> {
  const safeTopic = topic.replace(/final headcount|escalation/gi, "update");
  await db
    .insert(notices)
    .values({
      runId,
      topic: safeTopic,
      body,
      createdAt: now,
      dedupeKey: dedupeKey ?? null,
      atClose,
    })
    .onConflictDoNothing();
}

async function sendNotice(ctx: Ctx, run: EventRow, batch: NoticeRow[]): Promise<void> {
  const ids = batch.map((n) => n.id);
  const topic = batch.length === 1 ? batch[0].topic : `${batch.length} updates`;
  const body =
    batch.length === 1
      ? batch[0].body
      : batch
          .map((n, i) => `${i + 1}. ${n.topic[0].toUpperCase()}${n.topic.slice(1)}\n${n.body}`)
          .join("\n\n");
  const r = noticeEmail(run.eventId, topic, body);
  await send(
    ctx,
    { kind: "event", run },
    {
      to: run.hostEmail,
      recipient: { kind: "host" },
      type: "NOTICE",
      seq: ids[0],
      subject: r.subject,
      text: r.text,
      onSent: async (tx, at) => {
        await tx
          .update(notices)
          .set({ sentAt: at, outboundKey: `NOTICE:${ids[0]}` })
          .where(
            sql`${notices.id} in (${sql.join(
              ids.map((i) => sql`${i}`),
              sql`, `,
            )})`,
          );
        await tx.update(events).set({ lastNoticeFlushAt: at }).where(eq(events.runId, run.runId));
      },
    },
  );
}

/** Mid-event flush: one batched email at most every NOTICE_BATCH_MINUTES. */
export async function flushNotices(ctx: Ctx, run: EventRow): Promise<void> {
  const pending = await ctx.db
    .select()
    .from(notices)
    .where(and(eq(notices.runId, run.runId), isNull(notices.sentAt), eq(notices.atClose, false)))
    .orderBy(asc(notices.id));
  if (!pending.length) return;
  const now = ctx.clock.now();
  const [fresh] = await ctx.db.select().from(events).where(eq(events.runId, run.runId));
  const last = fresh?.lastNoticeFlushAt;
  if (last && now.getTime() - last.getTime() < ctx.config.NOTICE_BATCH_MINUTES * 60_000) return;
  await sendNotice(ctx, fresh ?? run, pending);
}

/** At close: every pending notice goes out, each as its own email (HOST-03 "except at close"). */
export async function flushAllNoticesAtClose(ctx: Ctx, run: EventRow): Promise<void> {
  const pending = await ctx.db
    .select()
    .from(notices)
    .where(and(eq(notices.runId, run.runId), isNull(notices.sentAt)))
    .orderBy(asc(notices.id));
  for (const n of pending) await sendNotice(ctx, run, [n]);
}
