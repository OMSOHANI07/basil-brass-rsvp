"use client";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { allocate } from "@/lib/engine/allocator";

export type SeatGuest = {
  guestId: string;
  name: string;
  vip: boolean;
  display: string;
  plusOnes: number | null;
  seated: number | null;
  waitlistedPlusOnes: number | null;
  replyTime: string | null;
  finalStatus: string | null;
};

type Seat = { guestId: string; vip: boolean; host: boolean; name: string };

const PER_TABLE = 8;

/**
 * Live seating visual: round tables whose seats fill as RSVPs arrive (provisional strict-FCFS order while
 * the event is open; the final allocation once closed). VIP seats are edged in brass; anyone who does not
 * fit waits in the lounge.
 */
export function SeatingChart({
  guests,
  capacity,
  finalized,
}: {
  guests: SeatGuest[];
  capacity: number;
  finalized: boolean;
}) {
  const reduce = useReducedMotion();
  const seats: Seat[] = [];
  const lounge: Seat[] = [];
  if (finalized) {
    for (const g of guests) {
      if (g.finalStatus === "ATTENDING")
        for (let i = 0; i < (g.seated ?? 0); i++)
          seats.push({ guestId: g.guestId, vip: g.vip, host: i === 0, name: g.name });
      const wl =
        g.finalStatus === "WAITLISTED" ? 1 + (g.plusOnes ?? 0) : (g.waitlistedPlusOnes ?? 0);
      for (let i = 0; i < wl; i++)
        lounge.push({
          guestId: g.guestId,
          vip: g.vip,
          host: g.finalStatus === "WAITLISTED" && i === 0,
          name: g.name,
        });
    }
  } else {
    const parties = guests
      .map((g, row) => ({ g, row }))
      .filter(({ g }) => g.display === "ATTENDING")
      .map(({ g, row }) => ({
        guestId: g.guestId,
        vip: g.vip,
        replyTime: g.replyTime ? Date.parse(g.replyTime) : 0,
        row,
        plusOnes: g.plusOnes ?? 0,
      }));
    const { result } = allocate(parties, capacity);
    for (const g of guests) {
      const a = result.get(g.guestId);
      if (!a) continue;
      for (let i = 0; i < a.seats; i++)
        seats.push({ guestId: g.guestId, vip: g.vip, host: i === 0, name: g.name });
      const wl = a.status === "WAITLISTED" ? 1 + (g.plusOnes ?? 0) : a.waitlistedPlusOnes;
      for (let i = 0; i < wl; i++)
        lounge.push({
          guestId: g.guestId,
          vip: g.vip,
          host: a.status === "WAITLISTED" && i === 0,
          name: g.name,
        });
    }
  }
  const tables = Math.max(1, Math.ceil(capacity / PER_TABLE));
  const cols = Math.min(tables, 4);
  const rows = Math.ceil(tables / cols);
  const W = cols * 150;
  const H = rows * 150;
  return (
    <figure
      aria-label={`Seating: ${seats.length} of ${capacity} seats filled, ${lounge.length} in the waitlist lounge`}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 520 }}>
        {Array.from({ length: tables }, (_, t) => {
          const cx = (t % cols) * 150 + 75;
          const cy = Math.floor(t / cols) * 150 + 75;
          const n = Math.min(PER_TABLE, capacity - t * PER_TABLE);
          return (
            <g key={t}>
              <circle
                cx={cx}
                cy={cy}
                r={34}
                fill="var(--surface-solid)"
                stroke="var(--hairline-strong)"
              />
              <circle
                cx={cx}
                cy={cy}
                r={27}
                fill="none"
                stroke="var(--brass-1)"
                strokeOpacity={0.35}
                strokeDasharray="1 3"
              />
              <text
                x={cx}
                y={cy + 4}
                textAnchor="middle"
                fontSize="11"
                fill="var(--ink-faint)"
                className="tnum"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                {t + 1}
              </text>
              {Array.from({ length: n }, (_, i) => {
                const idx = t * PER_TABLE + i;
                const a = (i / n) * Math.PI * 2 - Math.PI / 2;
                const x = cx + Math.cos(a) * 52;
                const y = cy + Math.sin(a) * 52;
                const s = seats[idx];
                return (
                  <g key={i}>
                    <circle cx={x} cy={y} r={9} fill="none" stroke="var(--hairline-strong)" />
                    <AnimatePresence>
                      {s && (
                        <motion.circle
                          key={`${s.guestId}-${idx}`}
                          cx={x}
                          cy={y}
                          r={8}
                          fill={
                            s.host
                              ? "var(--basil)"
                              : "color-mix(in srgb, var(--basil) 62%, var(--base))"
                          }
                          stroke={s.vip ? "var(--brass-2)" : "transparent"}
                          strokeWidth={2.5}
                          initial={reduce ? false : { scale: 0, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0, opacity: 0 }}
                          transition={{
                            type: "spring",
                            stiffness: 260,
                            damping: 18,
                            delay: reduce ? 0 : (idx % 24) * 0.02,
                          }}
                          style={{ transformOrigin: `${x}px ${y}px` }}
                        >
                          <title>{`${s.guestId} ${s.name}${s.host ? "" : " (guest)"}${s.vip ? " · VIP" : ""}`}</title>
                        </motion.circle>
                      )}
                    </AnimatePresence>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-soft">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-basil" /> Guest
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-full"
            style={{ background: "color-mix(in srgb, var(--basil) 62%, var(--base))" }}
          />{" "}
          Plus-one
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full ring-2 ring-[var(--brass-2)]" /> VIP party
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-champagne" /> Lounge (waitlist)
        </span>
        {!finalized && (
          <span className="text-ink-faint">Provisional — seats are confirmed at close.</span>
        )}
      </figcaption>
      {lounge.length > 0 && (
        <div className="mt-4 rounded-2xl border border-[var(--hairline)] p-3">
          <div className="eyebrow mb-2 !text-[10px]">The lounge · waitlist</div>
          <div className="flex flex-wrap gap-1.5">
            {lounge.map((l, i) => (
              <motion.span
                key={`${l.guestId}-${i}`}
                layout
                title={`${l.guestId} ${l.name}`}
                className={`size-3.5 rounded-full bg-champagne ${l.vip ? "ring-2 ring-[var(--brass-2)]" : ""} ${l.host ? "" : "opacity-70"}`}
              />
            ))}
          </div>
        </div>
      )}
    </figure>
  );
}
