/**
 * Builds .xlsx fixtures FROM the official template (docs/BasilBrass_Input_Template.xlsx): same sheets,
 * header styling, column widths and frozen panes; only cell contents change.
 */
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import path from "node:path";

export const TEMPLATE_PATH = path.join(process.cwd(), "docs", "BasilBrass_Input_Template.xlsx");

export type Cell =
  | string
  | number
  | boolean
  | null
  | { formula: string; result?: number | string }
  | { error: string };

export type WorkbookSpec = {
  guestSheetName?: string | null; // null = remove sheet
  eventSheetName?: string | null;
  guestHeaders?: string[];
  guests?: Cell[][];
  eventHeaders?: string[];
  events?: Cell[][];
  extraSheets?: { name: string; rows: Cell[][]; hidden?: boolean }[];
};

export const GUEST_HEADERS = ["guest_id", "name", "email", "vip"];
export const EVENT_HEADERS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];

function setRow(ws: ExcelJS.Worksheet, r: number, values: Cell[], styleFrom?: ExcelJS.Row) {
  const row = ws.getRow(r);
  values.forEach((v, i) => {
    const cell = row.getCell(i + 1);
    cell.value = v === null ? null : (v as ExcelJS.CellValue);
    if (styleFrom) cell.style = { ...styleFrom.getCell(Math.min(i + 1, 4)).style };
  });
  row.commit();
}

export async function buildWorkbook(spec: WorkbookSpec): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(readFileSync(TEMPLATE_PATH) as unknown as ArrayBuffer);
  const gws = wb.getWorksheet("Guests")!;
  const ews = wb.getWorksheet("Event")!;
  const gDataStyle = gws.getRow(2);
  const eDataStyle = ews.getRow(2);

  const fill = (
    ws: ExcelJS.Worksheet,
    headers: string[],
    rows: Cell[][],
    dataStyle: ExcelJS.Row,
  ) => {
    const headerRow = ws.getRow(1);
    const hStyle = { ...headerRow.getCell(1).style };
    for (let c = 1; c <= Math.max(headers.length, ws.columnCount); c++)
      headerRow.getCell(c).value = null;
    headers.forEach((h, i) => {
      headerRow.getCell(i + 1).value = h;
      headerRow.getCell(i + 1).style = hStyle;
    });
    headerRow.commit();
    for (let r = ws.rowCount; r >= 2; r--) ws.spliceRows(r, 1);
    rows.forEach((vals, i) => setRow(ws, i + 2, vals, dataStyle));
  };
  fill(gws, spec.guestHeaders ?? GUEST_HEADERS, spec.guests ?? [], gDataStyle);
  fill(ews, spec.eventHeaders ?? EVENT_HEADERS, spec.events ?? [], eDataStyle);
  if (spec.guestSheetName === null) wb.removeWorksheet(gws.id);
  else if (spec.guestSheetName) gws.name = spec.guestSheetName;
  if (spec.eventSheetName === null) wb.removeWorksheet(ews.id);
  else if (spec.eventSheetName) ews.name = spec.eventSheetName;
  for (const x of spec.extraSheets ?? []) {
    const ws = wb.addWorksheet(x.name, { state: x.hidden ? "hidden" : "visible" });
    x.rows.forEach((vals, i) => setRow(ws, i + 1, vals));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function guestsN(
  n: number,
  opts: { vip?: (i: number) => boolean; domain?: string } = {},
): Cell[][] {
  return Array.from({ length: n }, (_, i) => {
    const id = `G${String(i + 1).padStart(3, "0")}`;
    return [
      id,
      `Guest ${i + 1}`,
      `${id.toLowerCase()}@${opts.domain ?? "x.test"}`,
      opts.vip?.(i) ? "Yes" : "No",
    ];
  });
}

/** Spec 5 default fixture: EV-T "Test Dinner", cap 10, gap 20, window 90, host host@bb.test. */
export function defaultEvent(
  over: Partial<Record<"id" | "name" | "cap" | "host" | "gap" | "window", Cell>> = {},
): Cell[] {
  const d = {
    id: "EV-T",
    name: "Test Dinner",
    cap: 10,
    host: "host@bb.test",
    gap: 20,
    window: 90,
    ...over,
  };
  return [d.id, d.name, d.cap, d.host, d.gap, d.window];
}

export function templateBytes(): Buffer {
  return readFileSync(TEMPLATE_PATH);
}
