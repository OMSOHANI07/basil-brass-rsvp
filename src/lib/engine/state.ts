/**
 * Guest state machine (spec 3.3) and reply application (RPL-*, CLR-*, DEC-*). Every change writes an
 * audit row with a snapshot of the guest's RSVP fields (DATA-01, DATA-04).
 */
import { and, eq } from "drizzle-orm";
import type { Ctx } from "../context";
import type { Classification } from "../interpret/schema";
import { audit, guests } from "../store/schema";
import type { Db, EventRow, GuestRow, InboundRow } from "../store/types";
import type { GuestState } from "../types";
import { addNotice } from "../report/notices";

export type Snapshot = {
  state: string;
  plusOnes: number | null;
  people: { who: string; diet: string[] }[] | null;
  replyTime: string | null;
  suppressed: boolean;
  clarificationSent: boolean;
  firstReplyAt: string | null;
  bounced: boolean;
};

export function snapshot(g: GuestRow): Snapshot {
  return {
    state: g.state,
    plusOnes: g.plusOnes,
    people: g.people,
    replyTime: g.replyTime?.toISOString() ?? null,
    suppressed: g.suppressed,
    clarificationSent: g.clarificationSent,
    firstReplyAt: g.firstReplyAt?.toISOString() ?? null,
    bounced: g.bounced,
  };
}

/** Applies a patch to a guest and writes the audit row in the same call. */
export async function updateGuest(
  db: Db,
  g: GuestRow,
  patch: Partial<GuestRow>,
  reason: string,
  at: Date,
  inboundId: number | null = null,
): Promise<GuestRow> {
  const next = { ...g, ...patch } as GuestRow;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { runId, guestId, ...rest } = patch as GuestRow;
  if (Object.keys(rest).length) {
    await db
      .update(guests)
      .set(rest)
      .where(and(eq(guests.runId, g.runId), eq(guests.guestId, g.guestId)));
  }
  await db.insert(audit).values({
    runId: g.runId,
    guestId: g.guestId,
    fromState: g.state,
    toState: next.state,
    reason,
    inboundId,
    data: snapshot(next),
    at,
  });
  return next;
}

/**
 * A follow-up that changes the party size often says nothing about people already described
 * ("bringing my brother too"): keep a known requirement instead of resetting it to None.
 */
export function mergeDiets(
  next: { who: string; diet: string[] }[],
  prev: { who: string; diet: string[] }[] | null,
): { who: string; diet: string[] }[] {
  return next.map((p, i) => {
    const old = prev?.[i]?.diet ?? [];
    const isDefault = p.diet.length === 0 || (p.diet.length === 1 && p.diet[0] === "NONE");
    return isDefault && old.some((d) => d !== "NONE") ? { ...p, diet: old } : p;
  });
}

const OPEN_UNCLEAR: GuestState[] = ["UNCLEAR_PENDING", "AWAITING_CLARIFICATION", "UNCLEAR_FINAL"];

function quote(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 300 ? `${t.slice(0, 300)}...` : t;
}

/**
 * Applies one classified reply (received before close) to its sender only (RPL-13, RPL-16).
 * Returns the updated guest.
 */
export async function applyReply(
  ctx: Ctx,
  run: EventRow,
  g0: GuestRow,
  msg: InboundRow,
  c: Classification,
): Promise<GuestRow> {
  const db = ctx.db;
  const at = msg.receivedAt;
  const now = ctx.clock.now();
  const text = msg.cleanText ?? "";
  let g = g0;
  const state = g.state as GuestState;
  const notice = (topic: string, body: string, key: string) =>
    addNotice(db, run.runId, topic, body, now, key);
  const label = `${g.guestId} ${g.name}${g.vip ? " (VIP)" : ""}`;

  if (c.suspicious_instructions) {
    await notice(
      "suspicious reply flagged",
      `${label} sent a reply containing instructions to the system. Only their own RSVP was applied; nothing else changed.\nTheir words: "${quote(text)}"`,
      `inject:${msg.id}`,
    );
  }
  if (c.mentions_other_guests) {
    await notice(
      "reply mentions other guests",
      `${label} mentioned other people in their reply. Only ${g.guestId}'s own RSVP was applied; other guests are unchanged.\nTheir words: "${quote(text)}"`,
      `others:${msg.id}`,
    );
  }
  if (c.question_for_host) {
    await notice(
      "guest question needs a human",
      `${label} asked: "${quote(c.question_for_host)}"`,
      `question:${msg.id}`,
    );
  }

  // DEC-02 / D-05: declines are final; a later "yes" goes to the host, never applied automatically.
  if (state === "DECLINED" || state === "OPTED_OUT") {
    if (c.intent === "ATTENDING") {
      await notice(
        "declined guest wants to come",
        `${label} declined earlier but now writes that they can come. Their status stays DECLINED and we will not email them; contact them if you want to add them.\nTheir words: "${quote(text)}"`,
        `backin:${msg.id}`,
      );
    }
    if (c.opt_out && !g.suppressed)
      g = await updateGuest(db, g, { suppressed: true, suppressedAt: at }, "OPT_OUT", now, msg.id);
    else await updateGuest(db, g, {}, `REPLY_IGNORED ${c.intent} (terminal ${state})`, now, msg.id);
    return g;
  }

  const base: Partial<GuestRow> = { lastReplyText: text, firstReplyAt: g.firstReplyAt ?? at };
  const optPatch: Partial<GuestRow> = c.opt_out
    ? { suppressed: true, suppressedAt: g.suppressedAt ?? at }
    : {};
  const budgetLeft = !g.clarificationSent;

  if (c.opt_out && ctx.config.flags.F10_VIP_SOFT_ALERTS && g.vip && c.intent !== "ATTENDING") {
    await notice(
      "VIP opted out",
      `VIP ${label} asked not to be emailed${c.intent === "DECLINED" ? " and declined" : ""}. They are counted as not attending (no escalation, because they replied).\nTheir words: "${quote(text)}"`,
      `vipopt:${msg.id}`,
    );
  }

  if (c.intent === "ATTENDING" && c.plus_ones !== null) {
    // D-10 / D-25: the reply that made the guest attending fixes their place; a later answer that only
    // changes or clarifies the party size keeps it (incl. "coming with family" -> clarified size).
    const attendanceAlreadyClear = state === "ATTENDING_INTENT" || g.clarifyQuestion === "party";
    const keepTime = attendanceAlreadyClear && g.replyTime;
    if (c.plus_ones >= ctx.config.PLUS_ONE_FLAG) {
      await notice(
        "large party requested",
        `${label} asked to bring ${c.plus_ones} people. Seats are allocated at close; anyone who does not fit is waitlisted.`,
        `bigparty:${g.guestId}:${c.plus_ones}`,
      );
    }
    return updateGuest(
      db,
      g,
      {
        ...base,
        ...optPatch,
        state: "ATTENDING_INTENT",
        plusOnes: c.plus_ones,
        people: attendanceAlreadyClear ? mergeDiets(c.people, g.people) : c.people,
        replyTime: keepTime ? g.replyTime : at,
        clarifyQuestion: null,
        ackPending: ctx.config.flags.F01_ACK && !c.opt_out && !g.suppressed,
      },
      `REPLY ATTENDING +${c.plus_ones}${c.opt_out ? " opt_out" : ""}`,
      now,
      msg.id,
    );
  }

  if (c.intent === "DECLINED") {
    if (ctx.config.flags.F10_VIP_SOFT_ALERTS && g.vip && !c.opt_out) {
      await notice("VIP declined", `VIP ${label} declined.`, `vipdec:${g.guestId}`);
    }
    // DEC-07 / D-24: seat released, suppressed.
    return updateGuest(
      db,
      g,
      {
        ...base,
        state: "DECLINED",
        plusOnes: 0,
        people: null,
        suppressed: true,
        suppressedAt: g.suppressedAt ?? at,
      },
      `REPLY DECLINED${state === "ATTENDING_INTENT" ? " (seat released)" : ""}`,
      now,
      msg.id,
    );
  }

  // ATTENDING with unknown party size (X-55, CLR-06)
  if (c.intent === "ATTENDING" && c.plus_ones === null) {
    if (state === "ATTENDING_INTENT") {
      // keep the last clear answer
      return updateGuest(
        db,
        g,
        { ...base, ...optPatch },
        "REPLY ATTENDING party size unclear; last clear answer kept",
        now,
        msg.id,
      );
    }
    if (budgetLeft && !c.opt_out && !g.suppressed) {
      return updateGuest(
        db,
        g,
        {
          ...base,
          ...optPatch,
          state: "UNCLEAR_PENDING",
          clarifyQuestion: "party",
          // attendance is already clear: this reply fixes the guest's place in the queue (D-10)
          replyTime: g.replyTime ?? at,
          people: c.people.length ? c.people.slice(0, 1) : [{ who: "guest", diet: ["NONE"] }],
        },
        "REPLY ATTENDING party size unclear -> clarify",
        now,
        msg.id,
      );
    }
    // D-04: attendance clear, party size still unclear after the clarification -> 0 plus-ones.
    const people = c.people.length
      ? c.people.slice(0, 1)
      : (g.people?.slice(0, 1) ?? [{ who: "guest", diet: ["NONE"] }]);
    return updateGuest(
      db,
      g,
      {
        ...base,
        ...optPatch,
        state: "ATTENDING_INTENT",
        plusOnes: 0,
        people,
        replyTime: g.clarifyQuestion === "party" && g.replyTime ? g.replyTime : at,
        clarifyQuestion: null,
        ackPending: ctx.config.flags.F01_ACK && !c.opt_out && !g.suppressed,
      },
      "REPLY ATTENDING party size unclear after clarification -> 0 plus-ones (D-04)",
      now,
      msg.id,
    );
  }

  // UNCLEAR / NOT_AN_RSVP
  if (c.opt_out) {
    if (state === "ATTENDING_INTENT") {
      return updateGuest(
        db,
        g,
        { ...base, ...optPatch },
        "OPT_OUT (attending answer kept)",
        now,
        msg.id,
      );
    }
    // DEC-04 / D-08: opt-out with no answer -> OPTED_OUT (final DECLINED)
    return updateGuest(
      db,
      g,
      { ...base, ...optPatch, state: "OPTED_OUT" },
      "OPT_OUT no answer",
      now,
      msg.id,
    );
  }
  if (ctx.config.flags.F10_VIP_SOFT_ALERTS && g.vip) {
    await notice(
      "VIP reply unclear",
      `VIP ${label} replied but the answer is unclear${budgetLeft ? "; we have asked them once to confirm" : ""}.\nTheir words: "${quote(text)}"`,
      `vipunclear:${msg.id}`,
    );
  }
  if (state === "ATTENDING_INTENT") {
    if (budgetLeft && !g.suppressed) {
      // spec 3.3 note: a withdrawn yes gets the clarification if budget is left
      return updateGuest(
        db,
        g,
        { ...base, state: "UNCLEAR_PENDING", clarifyQuestion: "attendance" },
        "REPLY UNCLEAR after yes -> clarify",
        now,
        msg.id,
      );
    }
    return updateGuest(
      db,
      g,
      { ...base },
      "REPLY UNCLEAR after yes; last clear answer kept",
      now,
      msg.id,
    );
  }
  if (budgetLeft && !g.suppressed) {
    const q = g.clarifyQuestion === "party" && state === "UNCLEAR_PENDING" ? "both" : "attendance";
    return updateGuest(
      db,
      g,
      // attendance itself is now unclear: the guest no longer holds a place in the queue
      { ...base, state: "UNCLEAR_PENDING", clarifyQuestion: q, replyTime: null },
      `REPLY ${c.intent} -> clarify`,
      now,
      msg.id,
    );
  }
  // CLR-05: never a second clarification
  const next: GuestState =
    OPEN_UNCLEAR.includes(state) || state === "INVITED" ? "UNCLEAR_FINAL" : state;
  return updateGuest(
    db,
    g,
    { ...base, state: next, clarifyQuestion: "attendance", replyTime: null },
    `REPLY ${c.intent} still unclear`,
    now,
    msg.id,
  );
}
