import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** Reads the drizzle-kit SQL migrations in order (used for PGlite and the migrate script). */
export function migrationStatements(dir = path.join(process.cwd(), "drizzle")): string[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const out: string[] = [];
  for (const f of files) {
    const sqlText = readFileSync(path.join(dir, f), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      const s = stmt.trim();
      if (s) out.push(s);
    }
  }
  return out;
}
