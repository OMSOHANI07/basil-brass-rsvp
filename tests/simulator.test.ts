import { describe, expect, it } from "vitest";
import { generateEvent, runSimulation } from "../sim/simulate";

describe("Simulator (TC-X06, E-C)", () => {
  it("TC-X06 120-guest realistic event (seed 42): report equals simulator ground truth; all Family A checks pass", async () => {
    const [r] = await runSimulation(42, 1, { guests: 120 });
    expect(r.guests).toBe(120);
    expect(r.violations).toEqual([]);
    expect(r.exact).toBe(true);
    expect(r.reportHeadcount).toBe(r.truthHeadcount);
    expect(r.reportLatencySec).toBeLessThanOrEqual(60);
    expect(r.rebuiltMatches).toBe(true);
  });

  it("E-C01 generator is deterministic per seed and covers the behaviour mix", () => {
    const a = generateEvent(42, 0, { guests: 120 });
    const b = generateEvent(42, 0, { guests: 120 });
    expect(a.truth.headcount).toBe(b.truth.headcount);
    expect(new Set(a.guests.map((g) => g.behaviour)).size).toBeGreaterThanOrEqual(8);
    expect(a.truth.headcount).toBeLessThanOrEqual(a.capacity);
  });
});
