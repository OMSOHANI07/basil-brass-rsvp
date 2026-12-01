"use client";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from "framer-motion";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Number that rolls to its value. */
export function RollingNumber({
  value,
  decimals = 0,
  suffix = "",
  className = "",
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  const prev = useRef(0);
  useEffect(() => {
    if (reduce) return;
    const c = animate(prev.current, value, {
      duration: 1.1,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setShown(v),
    });
    prev.current = value;
    return () => c.stop();
  }, [value, reduce]);
  return (
    <span className={`tnum ${className}`}>
      {(reduce ? value : shown).toFixed(decimals)}
      {suffix}
    </span>
  );
}

/** Primary button with a gentle magnetic hover. */
export function MagneticButton({
  children,
  href,
  onClick,
  disabled,
  variant = "primary",
  type = "button",
  className = "",
  ...rest
}: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "ghost";
  type?: "button" | "submit";
  className?: string;
} & Omit<HTMLMotionProps<"span">, "children" | "onClick">) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 220, damping: 18 });
  const sy = useSpring(y, { stiffness: 220, damping: 18 });
  const onMove = (e: React.MouseEvent) => {
    if (reduce) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    x.set((e.clientX - r.left - r.width / 2) * 0.18);
    y.set((e.clientY - r.top - r.height / 2) * 0.25);
  };
  const reset = () => {
    x.set(0);
    y.set(0);
  };
  const cls =
    variant === "primary"
      ? "bg-ink text-[var(--base)] shadow-[0_10px_30px_-12px_rgba(28,27,25,0.55)] hover:shadow-[0_14px_40px_-14px_rgba(176,141,87,0.7)]"
      : "border border-[var(--hairline-strong)] text-ink hover:bg-[var(--hairline)]";
  const inner = (
    <motion.span
      style={{ x: sx, y: sy }}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-medium tracking-wide transition-[box-shadow,background-color] duration-300 ${cls} ${disabled ? "pointer-events-none opacity-40" : ""} ${className}`}
      {...rest}
    >
      {children}
    </motion.span>
  );
  if (href) {
    return (
      <Link
        href={href}
        onMouseMove={onMove}
        onMouseLeave={reset}
        className="inline-block rounded-full"
      >
        {inner}
      </Link>
    );
  }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      onMouseMove={onMove}
      onMouseLeave={reset}
      className="inline-block rounded-full disabled:cursor-not-allowed"
    >
      {inner}
    </button>
  );
}

const CHIP: Record<string, string> = {
  ATTENDING: "bg-[var(--basil-soft)] text-basil",
  DECLINED: "bg-[var(--burgundy-soft)] text-burgundy",
  WAITLISTED: "bg-champagne text-champagne-ink",
  NO_REPLY: "bg-[var(--hairline-strong)] text-ink-soft",
  UNCLEAR: "bg-[color-mix(in_srgb,var(--brass-2)_30%,transparent)] text-brass-text",
  AWAITING: "bg-[var(--hairline)] text-ink-soft",
  PENDING: "bg-[var(--hairline)] text-ink-faint",
  ACTIVE: "bg-[var(--basil-soft)] text-basil",
  CLOSED: "bg-[var(--hairline-strong)] text-ink-soft",
  REJECTED: "bg-[var(--burgundy-soft)] text-burgundy",
};

export function StateChip({ state, pulse = false }: { state: string; pulse?: boolean }) {
  const label =
    state === "NO_REPLY"
      ? "No reply"
      : state === "AWAITING"
        ? "Awaiting"
        : state.charAt(0) + state.slice(1).toLowerCase().replace("_", " ");
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${CHIP[state] ?? CHIP.AWAITING}`}
    >
      {pulse && <span className="pulse-dot size-1.5 rounded-full bg-basil" aria-hidden />}
      {label}
    </span>
  );
}

export function VipBadge() {
  return (
    <span className="vip-shimmer inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-[0.18em]">
      VIP
    </span>
  );
}

export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ type: "spring", stiffness: 90, damping: 20, delay }}
    >
      {children}
    </motion.div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/** Circular countdown to close. */
export function CountdownRing({
  start,
  end,
  now,
  size = 168,
  live = true,
}: {
  start: string | null;
  end: string | null;
  now: string;
  size?: number;
  live?: boolean;
}) {
  const base = useRef({ now: Date.parse(now), at: 0 });
  const [tick, setTick] = useState<number | null>(null);
  useEffect(() => {
    base.current = { now: Date.parse(now), at: performance.now() };
  }, [now]);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(
      () => setTick(base.current.now + (performance.now() - base.current.at)),
      1000,
    );
    return () => clearInterval(id);
  }, [live]);
  const t =
    live && tick !== null && Math.abs(tick - Date.parse(now)) < 15_000 ? tick : Date.parse(now);
  const s = start ? Date.parse(start) : t;
  const e = end ? Date.parse(end) : t;
  const total = Math.max(1, e - s);
  const left = Math.max(0, e - t);
  const frac = Math.min(1, left / total);
  const r = size / 2 - 10;
  const c = 2 * Math.PI * r;
  const mm = Math.floor(left / 60_000);
  const ss = Math.floor((left % 60_000) / 1000);
  return (
    <div
      className="relative grid place-items-center"
      style={{ width: size, height: size }}
      role="timer"
      aria-label={left > 0 ? `${mm} minutes ${ss} seconds until RSVPs close` : "RSVPs closed"}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="var(--hairline-strong)"
          strokeWidth="2"
          fill="none"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="url(#ring)"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - frac) }}
          transition={{ duration: 0.9, ease: "easeOut" }}
        />
        <defs>
          <linearGradient id="ring" x1="0" x2="1">
            <stop offset="0" stopColor="#B08D57" />
            <stop offset="1" stopColor="#D4B483" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute text-center">
        <div className="eyebrow !text-[10px]">{left > 0 ? "Closes in" : "Closed"}</div>
        <div className="font-display tnum text-4xl">
          {left > 0 ? `${mm}:${String(ss).padStart(2, "0")}` : "—"}
        </div>
      </div>
    </div>
  );
}

/** Headcount vs capacity gauge (semi-circle). */
export function Gauge({ value, max, label }: { value: number; max: number; label: string }) {
  const frac = max ? Math.min(1, value / max) : 0;
  const r = 70;
  const c = Math.PI * r;
  return (
    <div className="relative w-[180px]" role="img" aria-label={`${label}: ${value} of ${max}`}>
      <svg viewBox="0 0 180 100" className="w-full">
        <path
          d="M20 90 A70 70 0 0 1 160 90"
          stroke="var(--hairline-strong)"
          strokeWidth="10"
          fill="none"
          strokeLinecap="round"
        />
        <motion.path
          d="M20 90 A70 70 0 0 1 160 90"
          stroke="var(--basil)"
          strokeWidth="10"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - frac) }}
          transition={{ type: "spring", stiffness: 60, damping: 18 }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <div className="font-display text-3xl">
          <RollingNumber value={value} />
          <span className="text-ink-faint text-xl"> / {max}</span>
        </div>
        <div className="eyebrow !text-[10px]">{label}</div>
      </div>
    </div>
  );
}

export function MiniGauge({ value, max }: { value: number; max: number | null }) {
  const frac = max ? Math.min(1, value / max) : 0;
  return (
    <div
      className="flex items-center gap-2"
      aria-label={max ? `${value} of ${max} seats` : "no seats"}
    >
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--hairline-strong)]">
        <motion.div
          className="h-full rounded-full bg-basil"
          initial={{ width: 0 }}
          animate={{ width: `${frac * 100}%` }}
          transition={{ duration: 0.9 }}
        />
      </div>
      <span className="tnum text-xs text-ink-soft">{max ? `${value}/${max}` : "—"}</span>
    </div>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      {eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
      <h2 className="font-display text-3xl sm:text-4xl">{title}</h2>
      {children && <p className="mt-2 max-w-2xl text-ink-soft">{children}</p>}
    </div>
  );
}
