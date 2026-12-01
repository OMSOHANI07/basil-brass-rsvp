"use client";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";
import { MagneticButton } from "./ui";

/** A slowly animating table setting, drawn in SVG (no stock photos). */
function TableSetting() {
  const reduce = useReducedMotion();
  const draw = (d: number) =>
    reduce
      ? {}
      : {
          initial: { pathLength: 0, opacity: 0 },
          animate: { pathLength: 1, opacity: 1 },
          transition: { duration: 2.4, delay: d, ease: [0.22, 1, 0.36, 1] as const },
        };
  return (
    <svg
      viewBox="0 0 520 360"
      className="w-full max-w-[560px]"
      role="img"
      aria-label="An illustrated place setting with a candle"
    >
      <defs>
        <linearGradient id="brass" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#B08D57" />
          <stop offset="1" stopColor="#D4B483" />
        </linearGradient>
        <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#F6D9A0" stopOpacity="0.55" />
          <stop offset="1" stopColor="#F6D9A0" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="260" cy="300" rx="230" ry="26" fill="var(--hairline)" />
      <motion.circle
        cx="260"
        cy="225"
        r="92"
        fill="none"
        stroke="url(#brass)"
        strokeWidth="1.4"
        {...draw(0.1)}
      />
      <motion.circle
        cx="260"
        cy="225"
        r="70"
        fill="none"
        stroke="var(--ink)"
        strokeOpacity="0.35"
        strokeWidth="1"
        {...draw(0.4)}
      />
      <motion.path
        d="M245 210 c8 -14 22 -14 30 0 c-6 10 -24 10 -30 0z"
        fill="#3F5D4B"
        initial={reduce ? false : { scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 1.6, type: "spring", stiffness: 120, damping: 14 }}
        style={{ transformOrigin: "260px 210px" }}
      />
      <motion.path d="M260 216 v18" stroke="#3F5D4B" strokeWidth="1.3" {...draw(1.8)} />
      <motion.path
        d="M140 160 v130 M132 160 v34 M148 160 v34 M132 194 q8 10 16 0"
        stroke="var(--ink)"
        strokeOpacity="0.55"
        strokeWidth="1.3"
        fill="none"
        {...draw(0.6)}
      />
      <motion.path
        d="M378 160 v130 M378 160 q16 20 0 60"
        stroke="var(--ink)"
        strokeOpacity="0.55"
        strokeWidth="1.3"
        fill="none"
        {...draw(0.8)}
      />
      <motion.path
        d="M396 160 v130"
        stroke="var(--ink)"
        strokeOpacity="0.45"
        strokeWidth="1.3"
        {...draw(0.9)}
      />
      <motion.path
        d="M420 92 q0 40 22 46 q22 -6 22 -46 z M442 138 v40 M426 180 h32"
        stroke="url(#brass)"
        strokeWidth="1.3"
        fill="none"
        {...draw(1.1)}
      />
      <g>
        <circle cx="96" cy="96" r="60" fill="url(#glow)" className={reduce ? "" : "candle"} />
        <motion.rect
          x="88"
          y="104"
          width="16"
          height="70"
          rx="3"
          fill="var(--surface-solid)"
          stroke="var(--hairline-strong)"
          {...(reduce
            ? {}
            : {
                initial: { scaleY: 0 },
                animate: { scaleY: 1 },
                transition: { duration: 1.2, delay: 0.3 },
              })}
          style={{ transformOrigin: "96px 174px" }}
        />
        <path
          className={reduce ? "" : "candle"}
          d="M96 80 q9 12 0 22 q-9 -10 0 -22z"
          fill="#E8B964"
        />
        <path d="M80 174 h32" stroke="url(#brass)" strokeWidth="2" />
      </g>
      <motion.text
        x="260"
        y="342"
        textAnchor="middle"
        fontSize="13"
        letterSpacing="5"
        fill="var(--brass-text)"
        style={{ fontFamily: "var(--font-serif)" }}
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 2.2 }}
      >
        TABLE ONE · SEAT FOUR
      </motion.text>
    </svg>
  );
}

export function Hero() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 80]);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, reduce ? 1 : 0.2]);
  return (
    <section
      ref={ref}
      className="relative mx-auto grid max-w-6xl items-center gap-10 px-6 pb-16 pt-14 md:grid-cols-[1.1fr_1fr] md:pt-24"
    >
      <motion.div style={{ opacity: fade }}>
        <motion.div
          className="eyebrow mb-5"
          initial={reduce ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
        >
          RSVP &amp; headcount, by Basil &amp; Brass
        </motion.div>
        <motion.h1
          className="font-display text-[3.2rem] leading-[0.98] sm:text-7xl"
          initial={reduce ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 70, damping: 18, delay: 0.1 }}
        >
          Every seat,
          <br />
          <span className="brass-text-gradient italic">accounted for.</span>
        </motion.h1>
        <motion.p
          className="mt-6 max-w-lg text-lg leading-relaxed text-ink-soft"
          initial={reduce ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 70, damping: 18, delay: 0.25 }}
        >
          Upload one guest list. We invite every guest, follow up politely, read their replies in
          their own words — English, Hindi, Marathi or Hinglish — and send you one exact headcount
          with every dietary need.
        </motion.p>
        <motion.div
          className="mt-9 flex flex-wrap items-center gap-3"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
        >
          <MagneticButton href="/upload">Begin with a guest list</MagneticButton>
          <MagneticButton href="/history" variant="ghost">
            See past evenings
          </MagneticButton>
        </motion.div>
      </motion.div>
      <motion.div style={{ y }} className="flex justify-center">
        <TableSetting />
      </motion.div>
    </section>
  );
}
