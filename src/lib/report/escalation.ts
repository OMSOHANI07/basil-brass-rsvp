/** VIP escalation (VIP-01..VIP-04): one plain-text host email per silent VIP, subject [EV] ESCALATION [Gxxx]. */
import { and, asc, eq } from "drizzle-orm";
import { escalationEmail, type Rendered } from "../mail/templates";
import { inbound, outbound } from "../store/schema";
import type { Db, EventRow, GuestRow } from "../store/types";

export async function escalationFor(db: Db, run: EventRow, g: GuestRow): Promise<Rendered> {
  const sent = await db
    .select({ type: outbound.type, sentAt: outbound.sentAt })
    .from(outbound)
    .where(
      and(
        eq(outbound.runId, run.runId),
        eq(outbound.guestId, g.guestId),
        eq(outbound.status, "SENT"),
      ),
    )
    .orderBy(asc(outbound.id));
  const autos = await db
    .select({ id: inbound.id })
    .from(inbound)
    .where(
      and(eq(inbound.runId, run.runId), eq(inbound.guestId, g.guestId), eq(inbound.kind, "AUTO")),
    )
    .limit(1);
  return escalationEmail({
    eventId: run.eventId,
    guestId: g.guestId,
    name: g.name,
    email: g.email,
    invite: sent.find((s) => s.type === "INVITE")?.sentAt ?? null,
    reminders: sent.filter((s) => s.type === "REMINDER").map((s) => s.sentAt!),
    freeSeats: run.freeSeats ?? 0,
    bounced: g.bounced,
    autoRepliesOnly: autos.length > 0,
  });
}
