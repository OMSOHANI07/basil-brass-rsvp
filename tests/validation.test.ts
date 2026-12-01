import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Scenario } from "./helpers/harness";
import { FIXTURES } from "./helpers/fixtures";
import { buildWorkbook, defaultEvent, guestsN, templateBytes } from "./helpers/workbook";
import { events, outbound, uploads } from "@/lib/store/schema";
import { checkRejectedUpload } from "@/lib/evals/hard";
import type { UploadResponse } from "@/lib/engine/upload";

let s: Scenario;
afterEach(async () => s?.close());

async function up(name: keyof typeof FIXTURES) {
  s = await Scenario.create();
  return s.uploadSpec(FIXTURES[name], `${name}.xlsx`);
}
function fail(r: UploadResponse) {
  if (r.ok) throw new Error("expected rejection");
  return r;
}
async function allOutbound() {
  return s.db.select().from(outbound);
}
async function assertNoGuestEmail(r: UploadResponse) {
  const out = await allOutbound();
  expect(out.filter((o) => o.guestId !== "HOST")).toEqual([]);
  expect(await s.db.select().from(events)).toEqual([]);
  if (!r.ok) expect(await checkRejectedUpload(s.db, r.uploadId)).toEqual([]); // E-A13
}

describe("Validation (TC-V)", () => {
  it("TC-V01 valid template with 5 guests: event ACTIVE, 5 INVITEs, no host email at upload (F-02 off)", async () => {
    const r = await up("valid_basic");
    expect(r.ok).toBe(true);
    const out = await allOutbound();
    expect(out.map((o) => o.type)).toEqual(["INVITE", "INVITE", "INVITE", "INVITE", "INVITE"]);
    expect((await s.event()).status).toBe("ACTIVE");
    await s.runUntil(91);
    await s.assertFamilyA();
  });

  it("TC-V02 missing guests sheet: 1 host email '[EV-T] Guest list rejected - action needed' naming the sheet; 0 guest emails", async () => {
    const r = fail(await up("missing_guests_sheet"));
    const out = await allOutbound();
    expect(out).toHaveLength(1);
    expect(out[0].subject).toBe("[EV-T] Guest list rejected - action needed");
    expect(out[0].toAddr).toBe("host@bb.test");
    expect(out[0].body).toContain('"Guests" sheet is missing');
    expect(r.hostNotified).toBe(true);
    await assertNoGuestEmail(r);
  });

  it("TC-V03 missing event sheet: no email; upload response says the event sheet is missing (X-04, D-14)", async () => {
    const r = fail(await up("missing_event_sheet"));
    expect(await allOutbound()).toEqual([]);
    expect(r.errorLines.join("\n")).toContain('"Event" sheet is missing');
    expect(r.hostNotified).toBe(false);
    await assertNoGuestEmail(r);
  });

  it("TC-V04 empty guest list: host error email says the guest list is empty", async () => {
    const r = fail(await up("empty_guests"));
    const out = await allOutbound();
    expect(out).toHaveLength(1);
    expect(out[0].body).toContain("the guest list is empty");
    await assertNoGuestEmail(r);
  });

  it("TC-V05 guest with no email: error lists Guests row 4, column email; 0 guest emails (even to G001, G002)", async () => {
    const r = fail(await up("guest_no_email"));
    expect(r.errorLines).toContain(
      `- Guests sheet, row 4, column "email": email is missing. Type the guest's email address, e.g. name@company.com.`,
    );
    await assertNoGuestEmail(r);
  });

  it("TC-V06 no host email: no email sent; upload response lists the error (X-15)", async () => {
    const r = fail(await up("no_host"));
    expect(await allOutbound()).toEqual([]);
    expect(r.errors.some((e) => e.code === "X-15" && e.column === "host_email")).toBe(true);
    await assertNoGuestEmail(r);
  });

  it("TC-V07 malformed host email host@bb: as TC-V06 (X-16)", async () => {
    const r = fail(await up("bad_host"));
    expect(await allOutbound()).toEqual([]);
    expect(r.errors.some((e) => e.code === "X-16")).toBe(true);
    await assertNoGuestEmail(r);
  });

  it("TC-V08 malformed guest email g002@x: host error email; 0 guest emails (X-08)", async () => {
    const r = fail(await up("bad_email"));
    const out = await allOutbound();
    expect(out).toHaveLength(1);
    expect(out[0].body).toContain('found "g002@x"');
    await assertNoGuestEmail(r);
  });

  it("TC-V09 duplicate guest IDs: error lists both rows (X-09)", async () => {
    const r = fail(await up("dup_id"));
    expect(r.errorLines.join("\n")).toContain("rows 3 and 5");
    await assertNoGuestEmail(r);
  });

  it("TC-V10 duplicate emails with different case: error lists both rows (X-10, D-15)", async () => {
    const r = fail(await up("dup_email"));
    expect(r.errors.find((e) => e.code === "X-10")!.problem).toContain("rows 3 and 6");
    await assertNoGuestEmail(r);
  });

  it("TC-V11 capacity zero / negative / 'fifty' / 50.5: each rejected with a capacity error (X-18)", async () => {
    for (const name of [
      "bad_numbers_capacity_zero",
      "bad_numbers_capacity_negative",
      "bad_numbers_capacity_text",
      "bad_numbers_capacity_fraction",
    ] as const) {
      const r = fail(await up(name));
      expect(r.errors.map((e) => e.column)).toEqual(["venue_capacity"]);
      await assertNoGuestEmail(r);
      await s.close();
    }
    const r = fail(await up("bad_numbers_capacity_text"));
    expect(r.errorLines[0]).toContain('must be a whole number above 0 (found "fifty")');
  });

  it("TC-V12 capacity '100' text and 100.0: both accepted as 100 (IN-09)", async () => {
    for (const name of [
      "bad_numbers_capacity_string100",
      "bad_numbers_capacity_float100",
    ] as const) {
      const r = await up(name);
      expect(r.ok).toBe(true);
      expect((await s.event()).capacity).toBe(100);
      await s.close();
    }
    s = undefined as unknown as Scenario;
  });

  it("TC-V13 gap=0, gap=-5, window=-5, window blank: rejected (blank gap is not an error) (X-19)", async () => {
    for (const [name, col] of [
      ["bad_numbers_gap_zero", "reminder_gap_minutes"],
      ["bad_numbers_gap_negative", "reminder_gap_minutes"],
      ["bad_numbers_window_negative", "rsvp_window_minutes"],
      ["bad_numbers_window_blank", "rsvp_window_minutes"],
    ] as const) {
      const r = fail(await up(name));
      expect(r.errors.map((e) => e.column)).toContain(col);
      await assertNoGuestEmail(r);
      await s.close();
    }
    const r = await up("blank_gap");
    expect(r.ok).toBe(true);
  });

  it("TC-V14 multiple errors: one email listing all 3 errors with rows (X-22, IN-12)", async () => {
    const r = fail(await up("multi_error"));
    const out = await allOutbound();
    expect(out).toHaveLength(1);
    expect(r.errors.map((e) => `${e.sheet}:${e.row}:${e.column}`)).toEqual([
      "Guests:3:email",
      "Guests:5:vip",
      "Event:2:venue_capacity",
    ]);
    for (const line of r.errorLines) expect(out[0].body).toContain(line);
    await assertNoGuestEmail(r);
  });

  it("TC-V15 two event rows: rejected, one event per file (X-14)", async () => {
    const r = fail(await up("two_event_rows"));
    expect(r.errors.some((e) => e.code === "X-14")).toBe(true);
    expect((await allOutbound())[0].body).toContain("one event per file");
    await assertNoGuestEmail(r);
  });

  it("TC-V16 sheet name variants 'guest list' and 'EVENT DETAILS' accepted (IN-02)", async () => {
    const r = await up("header_variants");
    expect(r.ok).toBe(true);
  });

  it("TC-V17 header variants Guest ID, Name, EMAIL, Vip recognised; other aliases only via HEADER_ALIASES", async () => {
    const r = await up("header_variants");
    expect(r.ok).toBe(true);
    await s.close();
    // IN-03 normalisation ignores case, spaces, underscores and hyphens, so "E-mail" == email (see DEVIATIONS.md)
    s = await Scenario.create();
    expect(
      (
        await s.uploadSpec({
          guestHeaders: ["guest_id", "name", "E-mail", "vip"],
          guests: guestsN(2),
          events: [defaultEvent()],
        })
      ).ok,
    ).toBe(true);
    await s.close();
    // a real alias ("Email Address") is a missing-column error unless listed in HEADER_ALIASES
    s = await Scenario.create();
    const spec = {
      guestHeaders: ["guest_id", "name", "Email Address", "vip"],
      guests: guestsN(2),
      events: [defaultEvent()],
    };
    const r2 = fail(await s.uploadSpec(spec));
    expect(r2.errors.some((e) => e.code === "X-06" && e.column === "email")).toBe(true);
    await s.close();
    s = await Scenario.create({ HEADER_ALIASES: { emailaddress: "email" } });
    expect((await s.uploadSpec(spec)).ok).toBe(true);
  });

  it("TC-V18 trailing blank rows ignored; emails with spaces trimmed (IN-05)", async () => {
    const r = await up("header_variants");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.guests).toBe(5);
    const g = await s.guest("G001");
    expect(g.email).toBe("g001@x.test");
  });

  it("TC-V19 VIP values Yes, y, TRUE, 1, x, No, blank, 'maybe' (IN-07)", async () => {
    s = await Scenario.create();
    const vals = ["Yes", "y", true, 1, "x", "No", null, "maybe"];
    const rows = vals.map((v, i) => [`G00${i + 1}`, `Guest ${i + 1}`, `g00${i + 1}@x.test`, v]);
    const r = fail(await s.uploadSpec({ guests: rows, events: [defaultEvent()] }));
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ code: "X-12", row: 9, column: "vip" });
    expect(r.warnings.some((w) => w.code === "X-26" && w.rows?.includes(8))).toBe(true);
    await s.close();
    s = await Scenario.create();
    const ok = await s.uploadSpec({ guests: rows.slice(0, 7), events: [defaultEvent()] });
    expect(ok.ok).toBe(true);
    const vip = await Promise.all(
      rows.slice(0, 7).map(async (r) => (await s.guest(String(r[0]))).vip),
    );
    expect(vip).toEqual([true, true, true, true, true, false, false]);
  });

  it("TC-V20 not xlsx (.csv): rejected in the upload response (X-01)", async () => {
    s = await Scenario.create();
    const r = fail(await s.uploadBytes(readFileSync("fixtures/not_excel.csv"), "list.csv"));
    expect(r.errors[0].code).toBe("X-01");
    // the extension is not trusted: a csv renamed to .xlsx is still rejected
    const r2 = fail(await s.uploadBytes(readFileSync("fixtures/not_excel.csv"), "list.xlsx"));
    expect(r2.errors[0].code).toBe("X-01");
    expect(await allOutbound()).toEqual([]);
  });

  it("TC-V21 corrupt file (truncated zip): rejected (X-02)", async () => {
    s = await Scenario.create();
    const good = await buildWorkbook(FIXTURES.valid_basic);
    const r = fail(await s.uploadBytes(good.subarray(0, 600), "corrupt.xlsx"));
    expect(["X-01", "X-02"]).toContain(r.errors[0].code);
    const r2 = fail(await s.uploadBytes(readFileSync("fixtures/corrupt.xlsx"), "corrupt.xlsx"));
    expect(["X-01", "X-02"]).toContain(r2.errors[0].code);
    const cfb = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(fail(await s.uploadBytes(cfb, "protected.xlsx")).errors[0].code).toBe("X-02");
    expect(await allOutbound()).toEqual([]);
  });

  it("TC-V22 event already active: second upload rejected; only one set of INVITEs (X-21)", async () => {
    const r1 = await up("valid_basic");
    expect(r1.ok).toBe(true);
    const r2 = fail(await s.uploadSpec(FIXTURES.valid_basic));
    expect(r2.errors[0].code).toBe("X-21");
    const out = await allOutbound();
    expect(out.filter((o) => o.type === "INVITE")).toHaveLength(5);
    expect(out.filter((o) => o.type === "REJECTED")).toHaveLength(1);
    expect(await s.db.select().from(events)).toHaveLength(1);
    expect(await s.db.select().from(uploads)).toHaveLength(2);
  });

  it("TC-V23 missing event_id with a valid host: host email subject starts [NO-EVENT-ID] (X-17)", async () => {
    const r = fail(await up("no_event_id"));
    const out = await allOutbound();
    expect(out[0].subject).toBe("[NO-EVENT-ID] Guest list rejected - action needed");
    await assertNoGuestEmail(r);
  });

  it("TC-V24 warnings: 8 guests, capacity 5, window 300, gap 200 -> proceeds with 3 warnings (X-23..X-25)", async () => {
    s = await Scenario.create();
    const r = await s.uploadSpec({
      guests: guestsN(8),
      events: [defaultEvent({ cap: 5, window: 300, gap: 200 })],
    });
    expect(r.ok).toBe(true);
    const codes = r.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["X-23", "X-24", "X-25"]));
    expect(r.warnings.find((w) => w.code === "X-25")!.message).toContain(
      "Only 1 reminder is possible",
    );
  });

  it("TC-V25 formula cell capacity =50+50 uses the cached value 100 (X-20)", async () => {
    const r = await up("bad_numbers_capacity_formula");
    expect(r.ok).toBe(true);
    expect((await s.event()).capacity).toBe(100);
    await s.close();
    const r2 = fail(await up("bad_numbers_capacity_na"));
    expect(r2.errorLines[0]).toContain("#N/A");
  });

  it("TC-V26 official template as supplied: 1 INVITE; R1 T15, R2 T30, close T45, ESCALATION [G001], NO_REPLY report", async () => {
    s = await Scenario.create();
    const r = await s.uploadBytes(templateBytes(), "BasilBrass_Input_Template.xlsx");
    expect(r.ok).toBe(true);
    await s.runUntil(46);
    expect(await s.guestLog("G001")).toEqual(["INVITE@0", "REMINDER@15", "REMINDER@30"]);
    const out = await s.outbound();
    const esc = out.find((o) => o.type === "ESCALATION")!;
    expect(esc.subject).toBe("[EV-01] ESCALATION [G001]");
    expect(await s.report()).toBe(
      "G001 | NO_REPLY | 0\n\nTotal headcount: 0\n\nDietary requirements:\nNone: 0\n",
    );
    expect(
      out.find((o) => o.type === "FINAL_REPORT")!.sentAt!.getTime() -
        (await s.event()).closeAt!.getTime(),
    ).toBeLessThanOrEqual(60_000);
    await s.assertFamilyA();
  });

  it("TC-V06 extra: rejected upload is recorded in uploads with all errors (History)", async () => {
    const r = fail(await up("multi_error"));
    const [u] = await s.db.select().from(uploads).where(eq(uploads.id, r.uploadId));
    expect(u.accepted).toBe(false);
    expect((u.errors as unknown[]).length).toBe(3);
  });
});
