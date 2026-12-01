/** TIME-05: the only place in the codebase allowed to read the wall clock. */
export interface Clock {
  now(): Date;
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date(Date.now());
  }
}

/** Deterministic clock for tests and simulations. */
export class FakeClock implements Clock {
  private t: number;
  constructor(start: Date | number = Date.UTC(2026, 11, 1, 4, 30, 0)) {
    this.t = typeof start === "number" ? start : start.getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  set(t: Date | number): void {
    this.t = typeof t === "number" ? t : t.getTime();
  }
  advanceMs(ms: number): void {
    this.t += ms;
  }
  advanceMinutes(min: number): void {
    this.t += Math.round(min * 60_000);
  }
}

/** A clock shifted by a fixed offset (simulation fast-forward, simulation-mode events only). */
export class OffsetClock implements Clock {
  constructor(
    private readonly base: Clock,
    private readonly offsetMs: number,
  ) {}
  now(): Date {
    return new Date(this.base.now().getTime() + this.offsetMs);
  }
}

export const MINUTE = 60_000;
export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * MINUTE);
}
