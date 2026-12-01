import type { Metadata } from "next";
import {
  clarifyEmail,
  escalationEmail,
  inviteEmail,
  noticeEmail,
  partialEmail,
  rejectionEmail,
  reminderEmail,
  stillUnclearNotice,
  waitlistEmail,
  type Rendered,
} from "@/lib/mail/templates";

export const metadata: Metadata = { title: "Email previews" };

const ev = {
  eventId: "EV-01",
  eventName: "Annual Client Dinner",
  closeAt: new Date(Date.UTC(2026, 11, 1, 5, 15)),
};
const t0 = new Date(Date.UTC(2026, 11, 1, 4, 30));

const GOLDEN = `G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | ATTENDING | 3
G004 | NO_REPLY | 0
G005 | WAITLISTED | 0
G006 | ATTENDING | 1
G007 | NO_REPLY | 0
G008 | ATTENDING | 1

Total headcount: 7

Dietary requirements:
None: 4
Jain: 1
Vegan: 1
Vegetarian: 1
`;

const unclear = stillUnclearNotice([
  { guestId: "G007", name: "Sana", vip: false, lastReply: "still checking with my team" },
]);

const items: { name: string; to: string; r: Rendered }[] = [
  { name: "Invitation", to: "Guest", r: inviteEmail(ev, "Neha Joshi") },
  { name: "Reminder", to: "Guest", r: reminderEmail(ev, "Neha Joshi") },
  {
    name: "Clarification — attendance",
    to: "Guest",
    r: clarifyEmail(ev, "Neha Joshi", "attendance"),
  },
  { name: "Clarification — party size", to: "Guest", r: clarifyEmail(ev, "Neha Joshi", "party") },
  { name: "Waitlist", to: "Guest", r: waitlistEmail(ev, "Neha Joshi") },
  { name: "Partly seated (PARTIAL)", to: "Guest", r: partialEmail(ev, "Vikram", 1, 1) },
  {
    name: "Escalation",
    to: "Host",
    r: escalationEmail({
      eventId: "EV-01",
      guestId: "G004",
      name: "Karan",
      email: "karan@example.com",
      invite: t0,
      reminders: [new Date(t0.getTime() + 15 * 60_000), new Date(t0.getTime() + 30 * 60_000)],
      freeSeats: 0,
      bounced: false,
      autoRepliesOnly: false,
    }),
  },
  { name: "Final headcount", to: "Host", r: { subject: "[EV-01] Final headcount", text: GOLDEN } },
  {
    name: "Still-unclear notice",
    to: "Host",
    r: noticeEmail("EV-01", unclear.topic, unclear.body),
  },
  {
    name: "Guest list rejected",
    to: "Host",
    r: rejectionEmail("EV-01", [
      '- Guests sheet, row 4, column "email": email is missing. Type the guest\'s email address, e.g. name@company.com.',
      '- Event sheet, row 2, column "venue_capacity": must be a whole number above 0 (found "fifty"). Enter the number of seats as a whole number above 0, e.g. 60.',
    ]),
  },
];

export default function Previews() {
  return (
    <div className="mx-auto max-w-6xl px-6 pt-14">
      <div className="eyebrow">Correspondence</div>
      <h1 className="font-display mt-2 text-5xl">Every email we send</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        The exact wording from the specification. Guest emails carry a light HTML version with a
        plain-text alternative; everything addressed to the host is plain text. There is no caterer
        template — by design.
      </p>
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        {items.map((it) => (
          <article key={it.name} className="panel overflow-hidden rounded-3xl">
            <header className="border-b border-[var(--hairline)] px-6 py-4">
              <div className="eyebrow !text-[10px]">
                {it.name} · to {it.to}
              </div>
              <div className="mt-1 font-medium">{it.r.subject}</div>
            </header>
            {it.r.html ? (
              <iframe
                title={`${it.name} HTML preview`}
                srcDoc={it.r.html}
                className="h-[420px] w-full bg-[#FAF7F0]"
                sandbox=""
              />
            ) : (
              <pre className="tnum max-h-[420px] overflow-auto whitespace-pre-wrap px-6 py-5 font-mono text-[13px] leading-6">
                {it.r.text}
              </pre>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
