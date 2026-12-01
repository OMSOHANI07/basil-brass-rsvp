/** Appendix D fixture definitions (shared by scripts/make-fixtures.ts and the tests). */
import { defaultEvent, guestsN, type Cell, type WorkbookSpec } from "./workbook";

const five = guestsN(5, { vip: (i) => i === 0 });
const ev = (over: Parameters<typeof defaultEvent>[0] = {}) => [defaultEvent(over)];

export const GOLDEN_ROSTER: Cell[][] = [
  ["G001", "Asha", "asha@x.test", "Yes"],
  ["G002", "Rahul", "rahul@x.test", "No"],
  ["G003", "Meera", "meera@x.test", "No"],
  ["G004", "Karan", "karan@x.test", "Yes"],
  ["G005", "Neha", "neha@x.test", "No"],
  ["G006", "Vikram", "vikram@x.test", "No"],
  ["G007", "Sana", "sana@x.test", "No"],
  ["G008", "Arjun", "arjun@x.test", "Yes"],
];

export const FIXTURES: Record<string, WorkbookSpec> = {
  valid_basic: { guests: five, events: ev() },
  blank_gap: {
    guests: [["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"]],
    events: [["EV-01", "Annual Client Dinner", 60, "host@example.com", null, 45]],
  },
  short_gap: {
    guests: [["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"]],
    events: [["EV-01", "Annual Client Dinner", 60, "host@example.com", 3, 45]],
  },
  golden_ev01: {
    guests: GOLDEN_ROSTER,
    events: [["EV-01", "Client Dinner", 7, "host@bb.test", 20, 90]],
  },
  missing_guests_sheet: { guestSheetName: null, events: ev() },
  missing_event_sheet: { guests: five, eventSheetName: null },
  empty_guests: { guests: [], events: ev() },
  guest_no_email: {
    guests: five.map((r, i) => (i === 2 ? [r[0], r[1], null, r[3]] : r)),
    events: ev(),
  },
  bad_email: {
    guests: five.map((r, i) => (i === 1 ? [r[0], r[1], "g002@x", r[3]] : r)),
    events: ev(),
  },
  dup_id: { guests: five.map((r, i) => (i === 3 ? ["G002", r[1], r[2], r[3]] : r)), events: ev() },
  dup_email: {
    guests: five.map((r, i) => (i === 4 ? [r[0], r[1], "G002@X.TEST", r[3]] : r)),
    events: ev(),
  },
  bad_vip: {
    guests: five.map((r, i) => (i === 1 ? [r[0], r[1], r[2], "maybe"] : r)),
    events: ev(),
  },
  no_host: { guests: five, events: ev({ host: null }) },
  bad_host: { guests: five, events: ev({ host: "host@bb" }) },
  no_event_id: { guests: five, events: ev({ id: null }) },
  bad_numbers_capacity_zero: { guests: five, events: ev({ cap: 0 }) },
  bad_numbers_capacity_negative: { guests: five, events: ev({ cap: -5 }) },
  bad_numbers_capacity_text: { guests: five, events: ev({ cap: "fifty" }) },
  bad_numbers_capacity_fraction: { guests: five, events: ev({ cap: 50.5 }) },
  bad_numbers_capacity_blank: { guests: five, events: ev({ cap: null }) },
  bad_numbers_capacity_na: { guests: five, events: ev({ cap: { error: "#N/A" } }) },
  bad_numbers_capacity_formula: {
    guests: five,
    events: ev({ cap: { formula: "50+50", result: 100 } }),
  },
  bad_numbers_capacity_string100: { guests: five, events: ev({ cap: "100" }) },
  bad_numbers_capacity_float100: { guests: five, events: ev({ cap: 100.0 }) },
  bad_numbers_gap_zero: { guests: five, events: ev({ gap: 0 }) },
  bad_numbers_gap_negative: { guests: five, events: ev({ gap: -5 }) },
  bad_numbers_window_negative: { guests: five, events: ev({ window: -5 }) },
  bad_numbers_window_blank: { guests: five, events: ev({ window: null }) },
  multi_error: {
    guests: [
      ["G001", "Guest 1", "g001@x.test", "No"],
      ["G002", "Guest 2", null, "No"],
      ["G003", "Guest 3", "g003@x.test", "No"],
      ["G004", "Guest 4", "g004@x.test", "perhaps"],
    ],
    events: ev({ cap: 0 }),
  },
  two_event_rows: { guests: five, events: [defaultEvent(), defaultEvent({ id: "EV-U" })] },
  header_variants: {
    guestSheetName: "guest list",
    eventSheetName: "EVENT DETAILS",
    guestHeaders: ["Guest ID", "Name", "EMAIL", "Vip", "Notes"],
    guests: [
      ...five.map((r) => [r[0], r[1], `  ${r[2]}  `, r[3], "extra"]),
      [null, null, null, null, null],
      [null, null, null, null, null],
      [null, null, null, null, null],
    ],
    events: ev(),
  },
  big_120: {
    guests: guestsN(120, { vip: (i) => i % 6 === 0 }),
    events: [["EV-BIG", "Big Gala", 100, "host@bb.test", 20, 90]],
  },
};
