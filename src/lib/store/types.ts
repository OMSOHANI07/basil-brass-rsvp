import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

export type Schema = typeof schema;
/** Works for both the Neon (WebSocket Pool) driver and PGlite; transactions are assignable too. */
export type Db = PgDatabase<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

export type EventRow = typeof schema.events.$inferSelect;
export type GuestRow = typeof schema.guests.$inferSelect;
export type OutboundRow = typeof schema.outbound.$inferSelect;
export type InboundRow = typeof schema.inbound.$inferSelect;
export type NoticeRow = typeof schema.notices.$inferSelect;
export type AuditRow = typeof schema.audit.$inferSelect;
export type UploadRow = typeof schema.uploads.$inferSelect;
