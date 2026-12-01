/**
 * Course test kit "Test A - Full event" (fixtures/test_a_full_event.xlsx, anonymised), AUTOMATED mode:
 * replays the kit's Reply_Script at the SIM minutes on a fake clock (no real email) and compares with the
 * kit's own Expected_Guests, Expected_Emails and Expected_Report_Notices sheets (SIM rows).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { Scenario, minutesOf } from "./helpers/harness";
import { HOST, KIT, NOTICE_TOPICS, kitWithHost, readKit, replayScript } from "./helpers/kit";

let s: Scenario;
afterEach(async () => s?.close());

describe("Course test kit: Test A - Full event (EV-21)", () => {
  it("TEST-A the as-supplied file (host placeholder) is rejected with the error in the response and no email at all", async () => {
    s = await Scenario.create();
    const r = await s.uploadBytes(readFileSync(KIT), "Test_A_Full_Event.xlsx");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.map((e) => e.code)).toEqual(["X-16"]);
    expect(r.hostNotified).toBe(false);
    expect(s.transport.sent).toEqual([]);
  });

  it("TEST-A automated run matches Expected_Emails, Expected_Guests, the report and every SIM notice", async () => {
    const kit = await readKit();
    expect([
      kit.script.length,
      kit.emails.length,
      kit.guests.length,
      kit.report.length,
      kit.notices.length,
    ]).toEqual([16, 18, 8, 17, 12]);
    s = await Scenario.create();
    const up = await s.uploadBytes(await kitWithHost(), "Test_A_Full_Event.xlsx");
    expect(up.ok).toBe(true);
    if (!up.ok) return;
    // warnings: blank gap (default 20), blank VIP in row 5, 8 guests for 6 seats
    expect(up.warnings.map((w) => w.code).sort()).toEqual(["X-23", "X-26", "X-29"]);
    expect(up.warnings.find((w) => w.code === "X-29")!.message).toContain("20 minutes");
    expect(up.warnings.find((w) => w.code === "X-26")!.rows).toEqual([5]);
    expect((await s.event()).capacity).toBe(6);
    await replayScript(s, kit.script);
    await s.runUntil(61);

    // Expected_Emails (18, excluding host notices): order, minute, recipient, type, exact subject
    const out = (await s.outbound()).filter((o) => o.type !== "NOTICE");
    const got = out.map((o) => [
      String(minutesOf(o)),
      o.guestId === "HOST" ? "HOST" : `${o.guestId} ${o.toAddr}`,
      o.type,
      o.subject,
    ]);
    const want = kit.emails.map((r) => [r[2], r[3].startsWith("HOST") ? "HOST" : r[3], r[4], r[5]]);
    expect(got).toEqual(want);
    expect(out.find((o) => o.type === "ESCALATION")!.toAddr).toBe(HOST);

    // Final report, byte for byte
    expect(await s.report()).toBe(kit.report.join("\n") + "\n");

    // Expected_Guests
    for (const r of kit.guests) {
      const g = await s.guest(r[1]);
      expect(
        [
          g.emailNorm,
          g.vip ? "Yes" : "No",
          g.finalStatus,
          String(g.finalStatus === "ATTENDING" ? g.seated : 0),
          String(g.waitlistedPlusOnes ?? 0),
        ],
        r[1],
      ).toEqual([r[3], r[4], r[5], r[6], r[7]]);
      const types = out.filter((o) => o.guestId === r[1]).map((o) => o.type);
      expect(types.length, r[1]).toBe(Number(r[8]));
      const expanded = r[9].split(",").flatMap((t) => {
        const m = /^\s*(\w+)(?: x(\d+))?\s*$/.exec(t)!;
        return Array.from({ length: Number(m[2] ?? 1) }, () => m[1]);
      });
      expect(types, r[1]).toEqual(expanded);
    }

    // Every SIM notice, with the guest it names
    const notices = (await s.noticesRows()).map((n) => `${n.topic}\n${n.body}`);
    for (const line of kit.notices) {
      const [code, who] = line.split(" - ").map((x) => x.trim());
      const hit = notices.find(
        (n) => NOTICE_TOPICS[code].test(n) && (who === "-" || n.includes(who)),
      );
      expect(hit, `${code} ${who}`).toBeTruthy();
    }
    // nothing to G006 after he opted out, nothing to G008 after he declined, caterer never contacted
    expect(out.filter((o) => o.toAddr.includes("caterer"))).toEqual([]);
    // H-04: History counts each affected party once (G005, G006 waitlisted; G004 partly seated)
    const { listHistory } = await import("@/lib/history");
    const card = (await listHistory(s.db)).items.find((c) => c.status === "CLOSED")!;
    expect([card.headcount, card.capacity, card.waitlisted, card.escalations]).toEqual([
      6, 6, 3, 1,
    ]);
    await s.assertFamilyA();
  });
});
