/**
 * Roster validator (IN-02..IN-15, X-03..X-29). All-or-nothing: every error is collected and
 * reported together, grouped by sheet and sorted by row (IN-12, X-22).
 */
import type { Config } from "../config";
import { DEFAULT_CONFIG } from "../config";
import { cellText, type RawCell, type RawSheet } from "./parser";

export type ValidationError = {
  code: string;
  sheet: "Workbook" | "Guests" | "Event";
  row: number | null;
  column: string | null;
  problem: string;
  fix: string;
};

export type ValidationWarning = { code: string; message: string; rows?: number[] };

export type ValidEvent = {
  eventId: string;
  eventName: string;
  capacity: number;
  hostEmail: string;
  gapMin: number;
  gapDefaulted: boolean;
  windowMin: number;
};

export type ValidGuest = {
  guestId: string;
  rowNo: number;
  rosterIndex: number;
  name: string;
  email: string;
  emailNorm: string;
  vip: boolean;
};

export type ValidationResult =
  | { ok: true; event: ValidEvent; guests: ValidGuest[]; warnings: ValidationWarning[] }
  | {
      ok: false;
      errors: ValidationError[];
      warnings: ValidationWarning[];
      /** Raw event id (may be invalid/blank) for the rejection subject. */
      eventId: string | null;
      /** A valid host email, if one could be read (IN-13); null -> errors go to the upload response only (D-14). */
      hostEmail: string | null;
      eventName: string | null;
      guestCount: number;
    };

export const GUEST_COLUMNS = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_COLUMNS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;

/** IN-06: one @, a dot in the domain, no spaces (practical RFC 5322 subset). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isValidEmail(s: string): boolean {
  if (!EMAIL_RE.test(s)) return false;
  const domain = s.split("@")[1];
  return !domain.startsWith(".") && !domain.endsWith(".") && !domain.includes("..");
}

export function normHeader(h: string): string {
  return h.toLowerCase().replace(/[\s_\-]+/g, "");
}

function normSheetName(n: string): string {
  return n.trim().toLowerCase().replace(/\s+/g, " ");
}

function headerMap(
  row: RawCell[] | undefined,
  wanted: readonly string[],
  aliases: Record<string, string>,
) {
  const map = new Map<string, number>();
  if (!row) return map;
  row.forEach((cell, idx) => {
    const raw = normHeader(cellText(cell));
    if (!raw) return;
    const canonical =
      wanted.find((w) => normHeader(w) === raw) ??
      (aliases[raw] && wanted.includes(aliases[raw]) ? aliases[raw] : undefined);
    if (canonical && !map.has(canonical)) map.set(canonical, idx);
  });
  return map;
}

function findSheet(
  sheets: RawSheet[],
  names: string[],
  signature: string[],
  exclude: RawSheet | null,
): RawSheet | null {
  const byHeader = (s: RawSheet) => {
    const hdr = (s.rows[0] ?? []).map((c) => normHeader(cellText(c)));
    return signature.every((col) => hdr.includes(normHeader(col)));
  };
  // IN-02 / X-28: visible sheets first (by name, then by header row), hidden sheets only as a last resort.
  for (const pool of [
    sheets.filter((s) => !s.hidden && s !== exclude),
    sheets.filter((s) => s.hidden && s !== exclude),
  ]) {
    const hit = pool.find((s) => names.includes(normSheetName(s.name))) ?? pool.find(byHeader);
    if (hit) return hit;
  }
  return null;
}

type PosIntResult = { ok: true; value: number } | { ok: false; problem: string } | { ok: "blank" };

/** IN-09: positive integers; "100" and 100.0 accepted; fractions, zero, negatives, text and errors rejected. */
export function parsePositiveInt(c: RawCell | undefined): PosIntResult {
  if (!c || c.kind === "empty") return { ok: "blank" };
  if (c.kind === "error") return { ok: false, problem: `contains the Excel error ${c.value}` };
  let n: number;
  if (c.kind === "number") n = c.value;
  else if (c.kind === "string") {
    const s = c.value.replace(/,/g, "").trim();
    if (!/^[+-]?\d+(\.\d+)?$/.test(s))
      return { ok: false, problem: `must be a whole number above 0 (found "${c.value}")` };
    n = Number(s);
  } else return { ok: false, problem: `must be a whole number above 0 (found "${cellText(c)}")` };
  if (!Number.isInteger(n) || n <= 0) {
    return { ok: false, problem: `must be a whole number above 0 (found "${cellText(c)}")` };
  }
  return { ok: true, value: n };
}

function sortErrors(errors: ValidationError[]): ValidationError[] {
  const sheetOrder = { Workbook: 0, Guests: 1, Event: 2 } as const;
  return [...errors].sort(
    (a, b) => sheetOrder[a.sheet] - sheetOrder[b.sheet] || (a.row ?? 0) - (b.row ?? 0),
  );
}

export function validateRoster(sheets: RawSheet[], cfg: Config = DEFAULT_CONFIG): ValidationResult {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  const err = (e: Omit<ValidationError, "code"> & { code: string }) => errors.push(e);

  const guestSheet = findSheet(sheets, cfg.GUEST_SHEET_NAMES, ["guest_id", "email"], null);
  const eventSheet = findSheet(
    sheets,
    cfg.EVENT_SHEET_NAMES,
    ["event_id", "host_email"],
    guestSheet,
  );

  // ---------- Event sheet ----------
  let eventId: string | null = null;
  let eventName: string | null = null;
  let hostEmail: string | null = null;
  let capacity: number | null = null;
  let windowMin: number | null = null;
  let gapMin: number | null = null;
  let gapDefaulted = false;

  if (!eventSheet) {
    err({
      code: "X-04",
      sheet: "Workbook",
      row: null,
      column: null,
      problem: 'the "Event" sheet is missing',
      fix: 'Add a sheet named "Event" with the columns event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes (use the official template).',
    });
  } else {
    const hdr = headerMap(eventSheet.rows[0], EVENT_COLUMNS, cfg.HEADER_ALIASES);
    const missing = EVENT_COLUMNS.filter((c) => !hdr.has(c));
    for (const m of missing) {
      err({
        code: "X-04",
        sheet: "Event",
        row: 1,
        column: m,
        problem: `the column "${m}" is missing`,
        fix: `Add a column headed "${m}" in row 1, as in the official template.`,
      });
    }
    const dataRows: { rowNo: number; cells: RawCell[] }[] = [];
    eventSheet.rows.forEach((cells, i) => {
      if (i === 0) return;
      if (cells.some((c) => c.kind !== "empty")) dataRows.push({ rowNo: i + 1, cells });
    });
    if (dataRows.length === 0) {
      err({
        code: "X-13",
        sheet: "Event",
        row: 2,
        column: null,
        problem: "the Event sheet has no data row",
        fix: "Fill in row 2 with the event details (one event per file).",
      });
    } else {
      if (dataRows.length > 1) {
        err({
          code: "X-14",
          sheet: "Event",
          row: dataRows[1].rowNo,
          column: null,
          problem: `the Event sheet has ${dataRows.length} event rows, but only one event per file is allowed`,
          fix: "Keep exactly one event row (row 2); upload one file per event.",
        });
      }
      const { rowNo, cells } = dataRows[0];
      const get = (col: string) => (hdr.has(col) ? cells[hdr.get(col)!] : undefined);

      // event_id (IN-10, X-17)
      const idCell = get("event_id");
      if (hdr.has("event_id")) {
        if (idCell?.kind === "error") {
          err({
            code: "X-20",
            sheet: "Event",
            row: rowNo,
            column: "event_id",
            problem: `contains the Excel error ${idCell.value}`,
            fix: "Type the event ID, e.g. EV-01.",
          });
        } else {
          const raw = cellText(idCell).trim();
          if (!raw) {
            err({
              code: "X-17",
              sheet: "Event",
              row: rowNo,
              column: "event_id",
              problem: "the event ID is missing",
              fix: "Type a short event ID, e.g. EV-01.",
            });
          } else if (/[\[\]]/.test(raw)) {
            eventId = raw;
            err({
              code: "X-17",
              sheet: "Event",
              row: rowNo,
              column: "event_id",
              problem: `the event ID must not contain [ or ] (found "${raw}")`,
              fix: "Remove the square brackets, e.g. EV-01.",
            });
          } else eventId = raw;
        }
      }

      const nameCell = get("event_name");
      eventName = cellText(nameCell).trim() || null;
      if (hdr.has("event_name") && !eventName) {
        warnings.push({
          code: "IN-14",
          message: "The event name is blank; the event ID will be used in emails instead.",
        });
      }

      // host_email (X-15, X-16)
      if (hdr.has("host_email")) {
        const raw = cellText(get("host_email")).trim();
        if (!raw) {
          err({
            code: "X-15",
            sheet: "Event",
            row: rowNo,
            column: "host_email",
            problem: "the host email is missing",
            fix: "Type the email address that should receive the final headcount.",
          });
        } else if (!isValidEmail(raw)) {
          err({
            code: "X-16",
            sheet: "Event",
            row: rowNo,
            column: "host_email",
            problem: `the host email is not a valid address (found "${raw}")`,
            fix: "Check the address, e.g. host@company.com.",
          });
        } else hostEmail = raw;
      }

      // venue_capacity (X-18)
      if (hdr.has("venue_capacity")) {
        const r = parsePositiveInt(get("venue_capacity"));
        if (r.ok === true) capacity = r.value;
        else
          err({
            code: "X-18",
            sheet: "Event",
            row: rowNo,
            column: "venue_capacity",
            problem: r.ok === "blank" ? "the venue capacity is missing" : r.problem,
            fix: "Enter the number of seats as a whole number above 0, e.g. 60.",
          });
      }
      // rsvp_window_minutes (X-19)
      if (hdr.has("rsvp_window_minutes")) {
        const r = parsePositiveInt(get("rsvp_window_minutes"));
        if (r.ok === true) windowMin = r.value;
        else
          err({
            code: "X-19",
            sheet: "Event",
            row: rowNo,
            column: "rsvp_window_minutes",
            problem: r.ok === "blank" ? "the RSVP window is missing" : r.problem,
            fix: "Enter the RSVP window in minutes as a whole number above 0, e.g. 45.",
          });
      }
      // reminder_gap_minutes (X-19, X-29, REM-08)
      if (hdr.has("reminder_gap_minutes")) {
        const r = parsePositiveInt(get("reminder_gap_minutes"));
        if (r.ok === true) gapMin = r.value;
        else if (r.ok === "blank") gapDefaulted = true;
        else
          err({
            code: "X-19",
            sheet: "Event",
            row: rowNo,
            column: "reminder_gap_minutes",
            problem: r.problem,
            fix: "Enter the reminder gap in minutes as a whole number above 0 (e.g. 15), or leave it blank to use the default.",
          });
      }
    }
  }

  // ---------- Guests sheet ----------
  const guests: ValidGuest[] = [];
  if (!guestSheet) {
    err({
      code: "X-03",
      sheet: "Workbook",
      row: null,
      column: null,
      problem: 'the "Guests" sheet is missing',
      fix: 'Add a sheet named "Guests" with the columns guest_id, name, email, vip (use the official template).',
    });
  } else {
    const hdr = headerMap(guestSheet.rows[0], GUEST_COLUMNS, cfg.HEADER_ALIASES);
    const missing = GUEST_COLUMNS.filter((c) => !hdr.has(c));
    for (const m of missing) {
      err({
        code: "X-06",
        sheet: "Guests",
        row: 1,
        column: m,
        problem: `the column "${m}" is missing`,
        fix: `Add a column headed "${m}" in row 1, as in the official template.`,
      });
    }
    if (missing.length === 0) {
      const ids = new Map<string, number>();
      const emails = new Map<string, number>();
      const blankVipRows: number[] = [];
      const names = new Map<string, number>();
      let nonBlankRows = 0;
      guestSheet.rows.forEach((cells, i) => {
        if (i === 0) return;
        const rowNo = i + 1;
        const get = (col: string) => cells[hdr.get(col)!];
        const required = GUEST_COLUMNS.map((c) => get(c));
        if (required.every((c) => !c || c.kind === "empty")) return; // IN-05
        nonBlankRows++;
        let bad = false;
        for (const col of GUEST_COLUMNS) {
          const c = get(col);
          if (c?.kind === "error") {
            bad = true;
            err({
              code: "X-20",
              sheet: "Guests",
              row: rowNo,
              column: col,
              problem: `contains the Excel error ${c.value}`,
              fix: "Replace the formula or error with a plain value.",
            });
          }
        }
        const gid = cellText(get("guest_id")).trim();
        const name = cellText(get("name")).trim();
        const email = cellText(get("email")).trim();
        const vipRaw = cellText(get("vip")).trim().toLowerCase();

        if (get("guest_id")?.kind !== "error") {
          if (!gid) {
            bad = true;
            err({
              code: "X-11",
              sheet: "Guests",
              row: rowNo,
              column: "guest_id",
              problem: "the guest ID is missing",
              fix: "Give every guest a unique ID, e.g. G001.",
            });
          } else {
            const key = gid.toLowerCase();
            if (ids.has(key)) {
              bad = true;
              err({
                code: "X-09",
                sheet: "Guests",
                row: rowNo,
                column: "guest_id",
                problem: `the guest ID "${gid}" is used twice (rows ${ids.get(key)} and ${rowNo})`,
                fix: "Give each guest a different ID.",
              });
            } else ids.set(key, rowNo);
          }
        }
        if (get("email")?.kind !== "error") {
          if (!email) {
            bad = true;
            err({
              code: "X-07",
              sheet: "Guests",
              row: rowNo,
              column: "email",
              problem: "email is missing",
              fix: "Type the guest's email address, e.g. name@company.com.",
            });
          } else if (!isValidEmail(email)) {
            bad = true;
            err({
              code: "X-08",
              sheet: "Guests",
              row: rowNo,
              column: "email",
              problem: `the email address is not valid (found "${email}")`,
              fix: "Check the address: it needs one @ and a domain such as company.com, with no spaces.",
            });
          } else {
            const norm = email.toLowerCase();
            if (emails.has(norm)) {
              bad = true;
              err({
                code: "X-10",
                sheet: "Guests",
                row: rowNo,
                column: "email",
                problem: `the email "${email}" is used by two guests (rows ${emails.get(norm)} and ${rowNo})`,
                fix: "Each guest needs their own email address so replies can be matched.",
              });
            } else emails.set(norm, rowNo);
          }
        }
        let vip = false;
        if (get("vip")?.kind !== "error") {
          if (vipRaw === "") blankVipRows.push(rowNo);
          else if (cfg.VIP_TRUE.includes(vipRaw)) vip = true;
          else if (!cfg.VIP_FALSE.includes(vipRaw)) {
            bad = true;
            err({
              code: "X-12",
              sheet: "Guests",
              row: rowNo,
              column: "vip",
              problem: `the VIP value "${cellText(get("vip"))}" is not recognised`,
              fix: "Use Yes or No (Y/N, TRUE/FALSE, 1/0 and x also work); leave blank for not VIP.",
            });
          }
        }
        if (!name && gid) {
          warnings.push({
            code: "X-11",
            message: `Guests row ${rowNo}: name is blank; the email will be used to greet this guest.`,
            rows: [rowNo],
          });
        }
        if (name) {
          const nk = name.toLowerCase().replace(/\s+/g, " ");
          if (cfg.flags.F24_FUZZY_DUPLICATES && names.has(nk)) {
            warnings.push({
              code: "F-24",
              message: `Guests rows ${names.get(nk)} and ${rowNo} have the same name "${name}"; check they are different people.`,
              rows: [names.get(nk)!, rowNo],
            });
          } else names.set(nk, rowNo);
        }
        if (!bad) {
          guests.push({
            guestId: gid,
            rowNo,
            rosterIndex: guests.length,
            name: name || email.split("@")[0],
            email,
            emailNorm: email.toLowerCase(),
            vip,
          });
        }
      });
      if (nonBlankRows === 0) {
        err({
          code: "X-05",
          sheet: "Guests",
          row: 2,
          column: null,
          problem: "the guest list is empty",
          fix: "Add one row per guest starting in row 2 (guest_id, name, email, vip).",
        });
      }
      if (blankVipRows.length) {
        warnings.push({
          code: "X-26",
          message: `Blank VIP cell in Guests row${blankVipRows.length > 1 ? "s" : ""} ${blankVipRows.join(", ")}; treated as not VIP.`,
          rows: blankVipRows,
        });
      }
    }
  }

  // ---------- Warnings needing both sheets (IN-14) ----------
  if (windowMin !== null && gapDefaulted) {
    gapMin = Math.max(1, Math.floor(windowMin / 3));
    warnings.push({
      code: "X-29",
      message: `Reminder gap is blank, so the default of ${gapMin} minutes (one third of the ${windowMin}-minute window) is used.`,
    });
  }
  if (gapMin !== null && !gapDefaulted && gapMin < cfg.SHORT_GAP_WARNING_MIN) {
    warnings.push({
      code: "X-29",
      message: `Reminder gap of ${gapMin} minute${gapMin === 1 ? "" : "s"} is under ${cfg.SHORT_GAP_WARNING_MIN} minutes; guests may feel spammed.`,
    });
  }
  if (windowMin !== null && windowMin > cfg.OWNER_WINDOW_EXPECTATION_MIN) {
    warnings.push({
      code: "X-24",
      message: `The RSVP window is ${windowMin} minutes, longer than the owner's two-hour expectation (${cfg.OWNER_WINDOW_EXPECTATION_MIN} minutes).`,
    });
  }
  if (windowMin !== null && gapMin !== null) {
    const possible = [1, 2].filter((k) => k * gapMin! < windowMin!).length;
    if (possible < 2) {
      warnings.push({
        code: "X-25",
        message:
          possible === 0
            ? `The reminder gap (${gapMin} min) is not shorter than the window (${windowMin} min), so no reminders can be sent.`
            : `Only 1 reminder is possible: 2 x gap (${2 * gapMin} min) is not shorter than the window (${windowMin} min).`,
      });
    }
  }
  if (capacity !== null && guests.length > capacity) {
    warnings.push({
      code: "X-23",
      message: `There are ${guests.length} guests but only ${capacity} seats (before plus-ones); some guests may be waitlisted.`,
    });
  }
  if (hostEmail && guests.some((g) => g.emailNorm === hostEmail!.toLowerCase())) {
    warnings.push({
      code: "X-27",
      message:
        "The host email is also a guest email; messages from it count as that guest's RSVP only when they reply in the guest's own thread.",
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors: sortErrors(errors),
      warnings,
      eventId,
      hostEmail,
      eventName,
      guestCount: guests.length,
    };
  }
  return {
    ok: true,
    event: {
      eventId: eventId!,
      eventName: eventName ?? eventId!,
      capacity: capacity!,
      hostEmail: hostEmail!,
      gapMin: gapMin!,
      gapDefaulted,
      windowMin: windowMin!,
    },
    guests,
    warnings,
  };
}

/** Appendix A line format: - Guests sheet, row 4, column "email": email is missing. Fix ... */
export function formatError(e: ValidationError): string {
  const where =
    e.sheet === "Workbook"
      ? "Workbook"
      : `${e.sheet} sheet${e.row !== null ? `, row ${e.row}` : ""}${e.column ? `, column "${e.column}"` : ""}`;
  return `- ${where}: ${e.problem}. ${e.fix}`;
}
