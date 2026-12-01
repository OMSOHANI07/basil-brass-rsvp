import { MIGRATION_STATEMENTS } from "./migrations.generated";

/** The drizzle-kit SQL migrations, in order (embedded at generate time). */
export function migrationStatements(): string[] {
  return MIGRATION_STATEMENTS;
}
