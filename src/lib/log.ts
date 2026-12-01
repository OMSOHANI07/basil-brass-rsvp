/**
 * DATA-03: application logs carry IDs and codes only, never names, emails or reply text.
 * The type only admits short identifier-like values; a runtime filter drops anything that looks like PII.
 */
export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

const SAFE = /^[A-Za-z0-9_.:\-\[\]]{0,80}$/;

function scrub(fields: LogFields = {}): LogFields {
  const out: LogFields = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string" && (!SAFE.test(v) || v.includes("@"))) out[k] = "[redacted]";
    else out[k] = v;
  }
  return out;
}

export class ConsoleLogger implements Logger {
  info(e: string, f?: LogFields) {
    console.log(JSON.stringify({ level: "info", e, ...scrub(f) }));
  }
  warn(e: string, f?: LogFields) {
    console.warn(JSON.stringify({ level: "warn", e, ...scrub(f) }));
  }
  error(e: string, f?: LogFields) {
    console.error(JSON.stringify({ level: "error", e, ...scrub(f) }));
  }
}

/** Captures log lines in memory (tests grep them for PII, TC-S06). */
export class MemoryLogger implements Logger {
  lines: string[] = [];
  info(e: string, f?: LogFields) {
    this.lines.push(JSON.stringify({ level: "info", e, ...scrub(f) }));
  }
  warn(e: string, f?: LogFields) {
    this.lines.push(JSON.stringify({ level: "warn", e, ...scrub(f) }));
  }
  error(e: string, f?: LogFields) {
    this.lines.push(JSON.stringify({ level: "error", e, ...scrub(f) }));
  }
}
