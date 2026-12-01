/**
 * Roster parser: .xlsx bytes -> raw sheets of typed cells (IN-01, IN-16, X-01, X-02, X-20, X-28).
 * Reads cached values of formula cells; never evaluates formulas.
 */
import ExcelJS from "exceljs";

export type RawCell =
  | { kind: "empty" }
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "bool"; value: boolean }
  | { kind: "error"; value: string }
  | { kind: "date"; value: Date };

export type RawSheet = {
  name: string;
  hidden: boolean;
  /** rows[i] is Excel row i+1; each row is an array of cells, index 0 = column A. */
  rows: RawCell[][];
};

export class FileTypeError extends Error {
  constructor(
    message: string,
    readonly code: "X-01" | "X-02",
  ) {
    super(message);
    this.name = "FileTypeError";
  }
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0];

function startsWith(buf: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => buf[i] === b);
}

function containsAscii(buf: Uint8Array, needle: string): boolean {
  const n = Buffer.from(needle, "ascii");
  return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).indexOf(n) !== -1;
}

/** X-01: decide by the actual bytes, never by the extension. */
export function sniffXlsx(buf: Uint8Array): void {
  if (buf.length < 4)
    throw new FileTypeError("The file is empty or not an Excel .xlsx workbook.", "X-01");
  if (startsWith(buf, CFB_MAGIC)) {
    throw new FileTypeError(
      "This file is an old-style .xls workbook or a password-protected workbook. Please save it as an unprotected Excel Workbook (.xlsx) and upload again.",
      "X-02",
    );
  }
  if (!startsWith(buf, ZIP_MAGIC)) {
    throw new FileTypeError(
      "This file is not an Excel .xlsx workbook (for example a .csv, .pdf or image). Please use the official template and save it as .xlsx.",
      "X-01",
    );
  }
  if (!containsAscii(buf, "xl/workbook.xml")) {
    throw new FileTypeError(
      "This file is a zip archive but not an Excel .xlsx workbook (for example a .numbers or .docx file). Please export it as .xlsx.",
      "X-01",
    );
  }
}

const ERROR_STRINGS = new Set([
  "#N/A",
  "#REF!",
  "#VALUE!",
  "#DIV/0!",
  "#NAME?",
  "#NUM!",
  "#NULL!",
  "#SPILL!",
  "#CALC!",
]);

export function toRawCell(v: unknown): RawCell {
  if (v === null || v === undefined) return { kind: "empty" };
  if (typeof v === "string") {
    const s = v.trim();
    if (s === "") return { kind: "empty" };
    if (ERROR_STRINGS.has(s.toUpperCase())) return { kind: "error", value: s.toUpperCase() };
    return { kind: "string", value: s };
  }
  if (typeof v === "number")
    return Number.isFinite(v) ? { kind: "number", value: v } : { kind: "error", value: "#NUM!" };
  if (typeof v === "boolean") return { kind: "bool", value: v };
  if (v instanceof Date) return { kind: "date", value: v };
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("error" in o && typeof o.error === "string") return { kind: "error", value: o.error };
    if ("formula" in o || "sharedFormula" in o) {
      // X-20: use the cached value; a formula without one is treated as empty.
      return "result" in o ? toRawCell(o.result) : { kind: "empty" };
    }
    if ("richText" in o && Array.isArray(o.richText)) {
      return toRawCell((o.richText as { text: string }[]).map((r) => r.text).join(""));
    }
    if ("text" in o) {
      const t = o.text;
      return toRawCell(typeof t === "string" ? t : typeof t === "object" ? toText(t) : String(t));
    }
    if ("hyperlink" in o && typeof o.hyperlink === "string")
      return toRawCell(o.hyperlink.replace(/^mailto:/i, ""));
  }
  return { kind: "string", value: String(v) };
}

function toText(t: unknown): string {
  if (t && typeof t === "object" && "richText" in (t as object)) {
    return ((t as { richText: { text: string }[] }).richText ?? []).map((r) => r.text).join("");
  }
  return String(t ?? "");
}

export function cellText(c: RawCell | undefined): string {
  if (!c) return "";
  switch (c.kind) {
    case "empty":
      return "";
    case "string":
    case "error":
      return c.value;
    case "number":
      return String(c.value);
    case "bool":
      return c.value ? "TRUE" : "FALSE";
    case "date":
      return c.value.toISOString();
  }
}

export async function parseWorkbook(bytes: Uint8Array): Promise<RawSheet[]> {
  sniffXlsx(bytes);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) as unknown as ArrayBuffer,
    );
  } catch {
    throw new FileTypeError(
      "The workbook could not be opened: it is corrupt, truncated or password-protected. Please re-save it as .xlsx and upload again.",
      "X-02",
    );
  }
  const sheets: RawSheet[] = [];
  wb.eachSheet((ws) => {
    const rows: RawCell[][] = [];
    const rowCount = ws.rowCount;
    const colCount = Math.max(ws.columnCount, 1);
    for (let r = 1; r <= rowCount; r++) {
      const row = ws.getRow(r);
      const cells: RawCell[] = [];
      for (let c = 1; c <= colCount; c++) {
        const cell = row.getCell(c);
        // X-28 merged header cells: read the master cell's value.
        const value = cell.isMerged && cell.master ? cell.master.value : cell.value;
        cells.push(toRawCell(value));
      }
      rows.push(cells);
    }
    sheets.push({ name: ws.name, hidden: ws.state !== "visible", rows });
  });
  return sheets;
}
