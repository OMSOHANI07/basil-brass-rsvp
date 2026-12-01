import { afterEach, describe, expect, it } from "vitest";
import { Scenario, att, dec } from "./helpers/harness";
import { FIXTURES } from "./helpers/fixtures";
import { defaultEvent, guestsN, templateBytes } from "./helpers/workbook";
import {
  auditCsv,
  eventDetail,
  historyCsv,
  historySummary,
  listHistory,
  maskEmail,
  maskText,
  replayFrames,
  reportCsvRows,
  uploadDetail,
} from "@/lib/history";
import { checkAll } from "@/lib/evals/hard";

let s: Scenario;
afterEach(async () => s?.close());

describe("History", () => {
  it("H-02 a rejected upload appears in History with its full error list and 0 guest emails", async () => {
    s = await Scenario.create();
    const r = await s.uploadSpec(FIXTURES.multi_error, "multi_error.xlsx");
    expect(r.ok).toBe(false);
    const { items } = await listHistory(s.db);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      status: "REJECTED",
      kind: "rejected",
      errors: 3,
      eventId: "EV-T",
    });
    const d = (await uploadDetail(s.db, items[0].id))!;
    expect(d.guestEmails).toBe(0);
    expect((d.upload.errors as unknown[]).length).toBe(3);
    expect(d.hostEmails).toHaveLength(1);
    expect(d.upload.hostEmail).toBe("h***@bb.test");
  });

  it("H-03 two runs of EV-01 at different times both appear and stay isolated (DATA-02)", async () => {
    s = await Scenario.create();
    const a = await s.uploadBytes(templateBytes());
    await s.reply(5, "G001", "yes", att(0));
    await s.runUntil(46);
    s.jump(120);
    const b = await s.uploadBytes(templateBytes());
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.runId).not.toBe(b.runId);
    await s.reply(125, "G001", "no", dec());
    await s.runUntil(170);
    const { items } = await listHistory(s.db);
    expect(items.map((i) => [i.eventId, i.status])).toEqual([
      ["EV-01", "CLOSED"],
      ["EV-01", "CLOSED"],
    ]);
    expect(items[0].id).toBe(b.runId); // newest first (H-01)
    expect(items[1].headcount).toBe(1);
    expect(items[0].headcount).toBe(0);
    expect(await checkAll(s.db, a.runId)).toEqual([]);
    expect(await checkAll(s.db, b.runId)).toEqual([]);
    const da = (await eventDetail(s.db, a.runId))!;
    const db2 = (await eventDetail(s.db, b.runId))!;
    expect(da.outbound.every((o) => o.runId === a.runId)).toBe(true);
    expect(db2.inbound.map((m) => m.text)).toEqual(["no"]);
  });

  it("H-04 History summary numbers equal the sum over events", async () => {
    s = await Scenario.create();
    await s.uploadSpec({
      guests: guestsN(4, { vip: (i) => i === 3 }),
      events: [defaultEvent({ id: "EV-A", cap: 3 })],
    });
    const aRun = s.runId;
    await s.reply(2, "G001", "yes +1", att(1));
    await s.reply(3, "G002", "yes", att(0));
    await s.reply(4, "G003", "yes", att(0));
    await s.uploadSpec({ guests: guestsN(2), events: [defaultEvent({ id: "EV-B", cap: 10 })] });
    await s.uploadSpec(FIXTURES.no_host);
    await s.runUntil(91);
    const sum = await historySummary(s.db);
    const { items } = await listHistory(s.db, { limit: 50 });
    const evs = items.filter((i) => i.kind === "event");
    expect(sum.totalEvents).toBe(evs.length);
    expect(sum.guestsHandled).toBe(evs.reduce((x, i) => x + i.guests, 0));
    expect(sum.seatsFilled).toBe(evs.reduce((x, i) => x + i.headcount, 0));
    expect(sum.capacityOffered).toBe(13);
    expect(sum.vipEscalations).toBe(evs.reduce((x, i) => x + i.escalations, 0));
    expect(sum.vipEscalations).toBe(1);
    expect(sum.rejectedUploads).toBe(1);
    expect(sum.avgReplyRate).toBeCloseTo(evs.reduce((x, i) => x + i.replyRate, 0) / evs.length, 6);
    const emails = (await s.db.query.outbound.findMany()).filter((o) => o.status === "SENT").length;
    expect(sum.emailsSent).toBe(emails);
    const a = items.find((i) => i.id === aRun)!;
    expect(a.waitlisted).toBe(1); // G003 waitlisted (G001 2 + G002 1 fill the 3 seats)
  });

  it("H-05 search by name or ID, status and date filters, and sort orders", async () => {
    s = await Scenario.create();
    await s.uploadSpec({
      guests: guestsN(2),
      events: [defaultEvent({ id: "EV-GALA", name: "Winter Gala" })],
    });
    await s.uploadSpec({
      guests: guestsN(6),
      events: [defaultEvent({ id: "EV-LUNCH", name: "Board Lunch", cap: 6 })],
    });
    await s.uploadSpec(FIXTURES.bad_email);
    expect((await listHistory(s.db, { q: "gala" })).items.map((i) => i.eventId)).toEqual([
      "EV-GALA",
    ]);
    expect((await listHistory(s.db, { q: "ev-lunch" })).items.map((i) => i.eventName)).toEqual([
      "Board Lunch",
    ]);
    expect((await listHistory(s.db, { status: "REJECTED" })).items).toHaveLength(1);
    expect((await listHistory(s.db, { status: "ACTIVE" })).items).toHaveLength(2);
    expect((await listHistory(s.db, { sort: "largest" })).items[0].eventId).toBe("EV-LUNCH");
    expect((await listHistory(s.db, { from: "2030-01-01" })).items).toHaveLength(0);
    expect((await listHistory(s.db, { to: "2026-12-01" })).items).toHaveLength(3);
    const oldest = (await listHistory(s.db, { sort: "oldest" })).items;
    expect(oldest[0].eventId).toBe("EV-GALA");
    await s.runUntil(91);
    expect((await listHistory(s.db, { sort: "fullest" })).items[0].status).not.toBe("REJECTED");
    const page = await listHistory(s.db, { limit: 2, offset: 2 });
    expect(page.items).toHaveLength(1);
    expect(page.total).toBe(3);
  });

  it("H-06 event detail masks emails, includes the report, mail logs, notices, audit; replay frames rebuild the timeline", async () => {
    s = await Scenario.create();
    await s.uploadSpec({
      guests: guestsN(3, { vip: (i) => i === 0 }),
      events: [defaultEvent({ cap: 2 })],
    });
    await s.reply(5, "G002", "yes with wife", att(1));
    await s.reply(6, "G003", "yes", att(0));
    await s.runUntil(91);
    const d = (await eventDetail(s.db, s.runId))!;
    expect(d.run.reportText).toBe(await s.report());
    expect(d.guests[0].email).toBe("g***@x.test");
    expect(JSON.stringify(d)).not.toContain("g001@x.test");
    expect(d.outbound.some((o) => o.type === "ESCALATION" && o.body.includes("g***@x.test"))).toBe(
      true,
    );
    expect(d.inbound).toHaveLength(2);
    expect(d.notices.length).toBeGreaterThan(0);
    expect(d.audit.length).toBeGreaterThan(5);
    const frames = await replayFrames(s.db, s.runId);
    expect(frames[0].kind).toBe("email");
    expect(frames.filter((f) => f.kind === "close").length).toBe(3);
    expect(frames.find((f) => f.kind === "close" && f.guestId === "G002")!.seats).toBe(2);
    for (let i = 1; i < frames.length; i++) expect(frames[i].at >= frames[i - 1].at).toBe(true);
  });

  it("H-07 exports: history CSV, report CSV rows and audit CSV (F-07, F-29)", async () => {
    s = await Scenario.create();
    await s.uploadSpec({ guests: guestsN(2), events: [defaultEvent()] });
    await s.reply(5, "G001", "yes", att(1, [["VEGAN"], ["NONE"]]));
    await s.runUntil(91);
    const h = await historyCsv(s.db);
    expect(h.split("\n")[0]).toBe(
      "kind,id,event_id,event_name,uploaded_at_utc,status,guests,capacity,headcount,reply_rate,waitlisted,vip_escalations,minutes_to_report,errors",
    );
    expect(h).toContain(",EV-T,Test Dinner,");
    expect(await reportCsvRows(s.db, s.runId)).toEqual([
      { guestId: "G001", name: "Guest 1", status: "ATTENDING", count: 2, diets: "VEGAN; NONE" },
      { guestId: "G002", name: "Guest 2", status: "NO_REPLY", count: 0, diets: "" },
    ]);
    const a = await auditCsv(s.db, s.runId);
    expect(a.split("\n")[0]).toBe("id,at_utc,guest_id,from_state,to_state,reason,inbound_id");
    expect(a).toContain("FINAL_REPORT sent; event CLOSED");
  });

  it("H-01 masking helpers", () => {
    expect(maskEmail("neha.joshi@example.com")).toBe("n***@example.com");
    expect(maskEmail(null)).toBe("");
    expect(maskEmail("bad")).toBe("***");
    expect(maskText("VIP G001 Neha <neha@example.com> has")).toBe(
      "VIP G001 Neha <n***@example.com> has",
    );
  });
});
