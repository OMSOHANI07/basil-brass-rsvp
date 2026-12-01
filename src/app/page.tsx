import { Hero } from "@/components/Hero";
import { Reveal } from "@/components/ui";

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
    </>
  );
}
