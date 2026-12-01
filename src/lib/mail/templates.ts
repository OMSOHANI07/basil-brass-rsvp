/**
 * Appendix A email templates. Every subject starts with [{event_id}] (OUT-01); the guard re-checks.
 * Guest emails carry a light HTML alternative; host emails (report, escalation, notices) are plain text.
 * There is deliberately no caterer template (OUT-03, D-01).
 */
import { formatIST } from "../time";

export type Rendered = { subject: string; text: string; html?: string };

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const QUESTIONS = [
  "1. Are you coming?",
  "2. Are you bringing anyone? If yes, how many people?",
  "3. Any dietary requirements, for you or anyone you bring?",
];

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Classy, light HTML wrapper: ivory, serif heading, brass hairline. Content mirrors the text part. */
export function htmlWrap(heading: string, text: string): string {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.6">${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#FAF7F0;padding:32px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif;color:#1C1B19"><table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#FFFDF8;border:1px solid rgba(28,27,25,0.08);border-radius:14px"><tr><td style="padding:36px 36px 28px"><div style="font-family:Georgia,'Times New Roman',serif;font-size:13px;letter-spacing:0.18em;text-transform:uppercase;color:#B08D57">Basil &amp; Brass</div><h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;margin:10px 0 18px">${esc(heading)}</h1><div style="height:1px;background:linear-gradient(90deg,#B08D57,#D4B483);margin:0 0 22px"></div><div style="font-size:15px">${paras}</div></td></tr></table></body></html>`;
}

type EventInfo = { eventId: string; eventName: string; closeAt: Date };

export function inviteEmail(ev: EventInfo, guestName: string): Rendered {
  const subject = `[${ev.eventId}] You're invited: ${ev.eventName} - please RSVP`;
  const text = [
    `Hi ${firstName(guestName)},`,
    "",
    `You're invited to ${ev.eventName}. Please reply to this email by ${formatIST(ev.closeAt)} and tell us:`,
    "",
    ...QUESTIONS,
    "",
    "Just reply in your own words. Seats are limited and are confirmed when RSVPs close.",
    "",
    `If you'd rather not get emails about this event, reply "stop".`,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap(`You're invited to ${ev.eventName}`, text) };
}

export function reminderEmail(ev: EventInfo, guestName: string): Rendered {
  const subject = `[${ev.eventId}] Reminder: please RSVP for ${ev.eventName}`;
  const text = [
    `Hi ${firstName(guestName)}, we haven't heard from you yet. RSVPs close ${formatIST(ev.closeAt)}.`,
    "",
    ...QUESTIONS,
    "",
    `Just reply in your own words. Reply "stop" to opt out.`,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap(`A gentle reminder`, text) };
}

export const CLARIFY_ATTENDANCE = "Will you be attending - yes or no?";
export const CLARIFY_PARTY = "How many people in total, including you?";

export function clarifyEmail(
  ev: EventInfo,
  guestName: string,
  q: "attendance" | "party" | "both",
): Rendered {
  const subject = `[${ev.eventId}] Quick question about your RSVP`;
  const questions =
    q === "attendance"
      ? [CLARIFY_ATTENDANCE]
      : q === "party"
        ? [CLARIFY_PARTY]
        : [CLARIFY_ATTENDANCE, CLARIFY_PARTY];
  const text = [
    `Hi ${firstName(guestName)}, thanks for your reply. To save you a seat we need a clear answer:`,
    "",
    ...questions,
    "",
    `Please reply by ${formatIST(ev.closeAt)}. If we don't have a clear answer by then, we won't be able to hold a seat.`,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap("A quick question", text) };
}

export function waitlistEmail(ev: EventInfo, guestName: string): Rendered {
  const subject = `[${ev.eventId}] You are on the waitlist for ${ev.eventName}`;
  const text = [
    `Hi ${firstName(guestName)}, you are on the waitlist for ${ev.eventName}. The venue is full, so you (and anyone you planned to bring) do not have a seat at the moment. We'll contact you only if a seat opens up. Thank you for understanding.`,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap("You are on the waitlist", text) };
}

export function partialEmail(
  ev: EventInfo,
  guestName: string,
  seated: number,
  waitlisted: number,
): Rendered {
  const subject = `[${ev.eventId}] Your seat is confirmed - some of your guests are on the waitlist`;
  const text = [
    `Hi ${firstName(guestName)}, your seat at ${ev.eventName} is confirmed, with ${seated} seat(s) in total for your party.`,
    `The venue is full, so ${waitlisted} of the people you planned to bring ${waitlisted === 1 ? "is" : "are"} on the waitlist and ${waitlisted === 1 ? "does" : "do"} not have a seat at the moment. We'll contact you only if a seat opens up.`,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap("Your seat is confirmed", text) };
}

export function escalationEmail(args: {
  eventId: string;
  guestId: string;
  name: string;
  email: string;
  invite: Date | null;
  reminders: Date[];
  freeSeats: number;
  bounced: boolean;
  autoRepliesOnly: boolean;
}): Rendered {
  const subject = `[${args.eventId}] ESCALATION [${args.guestId}]`;
  const rem = args.reminders.length ? args.reminders.map(formatIST).join(", ") : "none";
  const why = args.bounced
    ? " (their address bounced)"
    : args.autoRepliesOnly
      ? " (only automatic out-of-office replies were received)"
      : "";
  const text = [
    `VIP ${args.guestId} ${args.name} <${args.email}> has not replied${why}. Emails sent: invite ${args.invite ? formatIST(args.invite) : "not sent"}, reminders ${rem}.`,
    `They are NOT counted in the final headcount. Seats still free: ${args.freeSeats}. Your call.`,
  ].join("\n");
  return { subject, text };
}

export function rejectionEmail(eventId: string | null, errorLines: string[]): Rendered {
  const id = eventId && !/[\[\]]/.test(eventId) ? eventId : "NO-EVENT-ID";
  const subject = `[${id}] Guest list rejected - action needed`;
  const text = [
    `We could not start ${id}. No emails have been sent to guests. Please fix and re-upload:`,
    "",
    ...errorLines,
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text };
}

export function noticeEmail(eventId: string, topic: string, body: string): Rendered {
  return { subject: `[${eventId}] Notice: ${topic}`, text: body };
}

export function stillUnclearNotice(
  rows: { guestId: string; name: string; vip: boolean; lastReply: string }[],
): { topic: string; body: string } {
  const lines = rows.map(
    (r) =>
      `${r.guestId} ${r.name} (${r.vip ? "VIP" : "not VIP"}): "${r.lastReply.replace(/\s+/g, " ").trim()}"`,
  );
  return {
    topic: "guests still unclear after follow-up",
    body: [
      "These guests replied but were still unclear after one follow-up, so they are counted as not attending:",
      "",
      ...lines,
      "",
      "You may want to contact them personally.",
    ].join("\n"),
  };
}

/** F-01 RSVP acknowledgement (only after an applied ATTENDING reply; never to declined/opted-out guests). */
export function ackEmail(ev: EventInfo, guestName: string, partySize: number): Rendered {
  const subject = `[${ev.eventId}] Thank you - your RSVP for ${ev.eventName}`;
  const text = [
    `Hi ${firstName(guestName)}, thanks, we have you down for ${partySize} ${partySize === 1 ? "person" : "people"}. Seats are confirmed when RSVPs close at ${formatIST(ev.closeAt)}.`,
    "",
    "If anything changes, just reply to this email.",
    "",
    "- Basil & Brass Events",
  ].join("\n");
  return { subject, text, html: htmlWrap("Thank you for your reply", text) };
}
