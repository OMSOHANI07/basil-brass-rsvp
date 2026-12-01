import { Hero } from "@/components/Hero";
import { MagneticButton, Reveal } from "@/components/ui";

const steps = [
  {
    n: "I",
    title: "Upload",
    body: "Drop the official Excel template: guests on one sheet, the evening on the other. We check every cell at once and tell you exactly what to fix — nobody is emailed until the list is right.",
  },
  {
    n: "II",
    title: "We handle every guest",
    body: "One invitation each, at most two gentle reminders, one clarifying question for a “maybe”. Declines and “please stop” are honoured forever. VIPs are seated first, then strictly in the order guests replied.",
  },
  {
    n: "III",
    title: "One perfect headcount",
    body: "When RSVPs close you receive a single plain email: one line per guest, the total including plus-ones, and every dietary requirement — counted for the people who actually have a seat.",
  },
];

export default function Home() {
  return (
    <>
      <Hero />
      <section className="mx-auto max-w-6xl px-6">
        <div className="brass-line mb-16" />
        <div className="grid gap-6 md:grid-cols-3">
          {steps.map((s, i) => (
            <Reveal key={s.n} delay={i * 0.08}>
              <article className="glass h-full rounded-3xl p-8">
                <div className="font-display brass-text-gradient text-5xl">{s.n}</div>
                <h2 className="font-display mt-4 text-3xl">{s.title}</h2>
                <p className="mt-3 leading-relaxed text-ink-soft">{s.body}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </section>
      <section className="mx-auto mt-24 max-w-6xl px-6">
        <Reveal>
          <div className="panel menu-card relative overflow-hidden rounded-[2rem] px-8 py-12 text-center sm:px-16">
            <div className="eyebrow">What lands in your inbox</div>
            <pre className="tnum mx-auto mt-6 inline-block text-left font-mono text-[13px] leading-6 text-ink-soft sm:text-sm">{`[EV-01] Final headcount

G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount: 2

Dietary requirements:
Vegetarian: 1
None: 1`}</pre>
            <p className="mx-auto mt-6 max-w-xl text-ink-soft">
              Exactly one of these per evening. A silent VIP gets a separate escalation, so the call
              stays yours. The caterer never hears from us — you forward the numbers when you are
              ready.
            </p>
            <div className="mt-8">
              <MagneticButton href="/upload">Plan an evening</MagneticButton>
            </div>
          </div>
        </Reveal>
      </section>
    </>
  );
}
