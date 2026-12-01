/**
 * Seat allocation v1.1 (spec 3.5, CAP-01..CAP-11, D-06, D-07, D-09):
 * strict first come, first served — VIP parties by reply time, then non-VIP parties by reply time,
 * ties by roster row. A party that only partly fits is split: guest first, then as many plus-ones as fit.
 */
export type Party = {
  guestId: string;
  vip: boolean;
  replyTime: number;
  row: number;
  plusOnes: number;
};

export type Allocation = {
  status: "ATTENDING" | "WAITLISTED";
  seats: number;
  waitlistedPlusOnes: number;
};

export class CapacityViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CapacityViolationError";
  }
}

export function priorityOrder<T extends Party>(parties: T[]): T[] {
  return [...parties].sort(
    (a, b) => (a.vip === b.vip ? 0 : a.vip ? -1 : 1) || a.replyTime - b.replyTime || a.row - b.row,
  );
}

export function allocate(
  parties: Party[],
  capacity: number,
): { result: Map<string, Allocation>; free: number; headcount: number } {
  const result = new Map<string, Allocation>();
  let free = capacity;
  for (const p of priorityOrder(parties)) {
    const size = 1 + p.plusOnes;
    if (free === 0) {
      result.set(p.guestId, { status: "WAITLISTED", seats: 0, waitlistedPlusOnes: p.plusOnes });
    } else if (size <= free) {
      result.set(p.guestId, { status: "ATTENDING", seats: size, waitlistedPlusOnes: 0 });
      free -= size;
    } else {
      // split: guest first, then (free - 1) plus-ones
      result.set(p.guestId, { status: "ATTENDING", seats: free, waitlistedPlusOnes: size - free });
      free = 0;
    }
  }
  const headcount = checkInvariants(result, capacity);
  return { result, free, headcount };
}

/** CAP-02 / X-64 and CAP-08 / E-A17 assertions over an allocation result; returns the headcount. */
export function checkInvariants(result: Map<string, Allocation>, capacity: number): number {
  const headcount = [...result.values()].reduce((s, r) => s + r.seats, 0);
  if (headcount > capacity)
    throw new CapacityViolationError(`headcount ${headcount} exceeds capacity ${capacity}`);
  const anyWaitlisted = [...result.values()].some(
    (r) => r.status === "WAITLISTED" || r.waitlistedPlusOnes > 0,
  );
  if (anyWaitlisted && headcount !== capacity) {
    throw new CapacityViolationError(
      `seats left empty (${headcount}/${capacity}) while someone is waitlisted`,
    );
  }
  return headcount;
}
