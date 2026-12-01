/**
 * Data model (spec 3.7) plus uploads, notices, ticks, rate_limits, sim_mailbox.
 * Each event run has an internal run_id; event_id is unique only among ACTIVE runs (IN-15, DATA-02).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  primaryKey,
  bigint,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const uploads = pgTable("uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  filename: text("filename").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  eventId: text("event_id"),
  eventName: text("event_name"),
  hostEmail: text("host_email"),
  accepted: boolean("accepted").notNull(),
  runId: uuid("run_id"),
  errors: jsonb("errors")
    .$type<unknown[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  warnings: jsonb("warnings")
    .$type<unknown[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  guestCount: integer("guest_count").notNull().default(0),
  /** Whether a rejection email went to the host (IN-13) or errors were only returned (D-14). */
  hostNotified: boolean("host_notified").notNull().default(false),
  ipHash: text("ip_hash"),
  createdAt: ts("created_at").notNull(),
});

export const events = pgTable(
  "events",
  {
    runId: uuid("run_id").primaryKey().defaultRandom(),
    eventId: text("event_id").notNull(),
    eventName: text("event_name").notNull(),
    capacity: integer("capacity").notNull(),
    hostEmail: text("host_email").notNull(),
    gapMin: integer("gap_min").notNull(),
    gapDefaulted: boolean("gap_defaulted").notNull().default(false),
    windowMin: integer("window_min").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    mailMode: text("mail_mode").notNull().default("simulation"),
    uploadId: uuid("upload_id"),
    uploadedAt: ts("uploaded_at").notNull(),
    t0: ts("t0"),
    closeAt: ts("close_at"),
    closedAt: ts("closed_at"),
    /** Allocation done & statuses frozen (close phase 1). */
    finalizedAt: ts("finalized_at"),
    warnings: jsonb("warnings")
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    reportText: text("report_text"),
    reportSentAt: ts("report_sent_at"),
    freeSeats: integer("free_seats"),
    /** Simulation fast-forward offset (simulation-mode events only). */
    clockOffsetMs: bigint("clock_offset_ms", { mode: "number" }).notNull().default(0),
    lastNoticeFlushAt: ts("last_notice_flush_at"),
    pausedReason: text("paused_reason"),
    operatorAlert: text("operator_alert"),
    llmTokens: integer("llm_tokens").notNull().default(0),
    /** TIME-07 lease (acquired under pg_try_advisory_xact_lock). */
    leaseOwner: text("lease_owner"),
    leaseUntil: ts("lease_until"),
  },
  (t) => [
    uniqueIndex("events_active_event_id")
      .on(t.eventId)
      .where(sql`status = 'ACTIVE'`),
    index("events_status").on(t.status),
  ],
);

export const guests = pgTable(
  "guests",
  {
    runId: uuid("run_id").notNull(),
    guestId: text("guest_id").notNull(),
    rowNo: integer("row_no").notNull(),
    rosterIndex: integer("roster_index").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailNorm: text("email_norm").notNull(),
    vip: boolean("vip").notNull().default(false),
    state: text("state").notNull().default("PENDING"),
    finalStatus: text("final_status"),
    plusOnes: integer("plus_ones"),
    seated: integer("seated"),
    waitlistedPlusOnes: integer("waitlisted_plus_ones"),
    people: jsonb("people").$type<{ who: string; diet: string[] }[]>(),
    replyTime: ts("reply_time"),
    firstReplyAt: ts("first_reply_at"),
    remindersSent: integer("reminders_sent").notNull().default(0),
    lastEmailAt: ts("last_email_at"),
    inviteSentAt: ts("invite_sent_at"),
    inviteMessageId: text("invite_message_id"),
    clarificationSent: boolean("clarification_sent").notNull().default(false),
    clarifyQuestion: text("clarify_question"),
    suppressed: boolean("suppressed").notNull().default(false),
    suppressedAt: ts("suppressed_at"),
    bounced: boolean("bounced").notNull().default(false),
    replyToken: text("reply_token").notNull(),
    lastReplyText: text("last_reply_text"),
    llmFailed: boolean("llm_failed").notNull().default(false),
    /** F-01: an acknowledgement is due for the latest applied ATTENDING reply. */
    ackPending: boolean("ack_pending").notNull().default(false),
    acksSent: integer("acks_sent").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.guestId] }),
    uniqueIndex("guests_reply_token").on(t.replyToken),
    index("guests_email_norm").on(t.emailNorm),
  ],
);

export const outbound = pgTable(
  "outbound",
  {
    id: serial("id").primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    runId: uuid("run_id"),
    uploadId: uuid("upload_id"),
    eventId: text("event_id").notNull(),
    guestId: text("guest_id").notNull(),
    type: text("type").notNull(),
    seq: integer("seq").notNull().default(1),
    toAddr: text("to_addr").notNull(),
    replyTo: text("reply_to"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    html: text("html"),
    messageId: text("message_id").notNull(),
    inReplyTo: text("in_reply_to"),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at"),
    error: text("error"),
    createdAt: ts("created_at").notNull(),
    sentAt: ts("sent_at"),
  },
  (t) => [
    uniqueIndex("outbound_idem").on(t.idempotencyKey),
    index("outbound_run").on(t.runId),
    index("outbound_msgid").on(t.messageId),
    index("outbound_sent_at").on(t.sentAt),
  ],
);

export const inbound = pgTable(
  "inbound",
  {
    id: serial("id").primaryKey(),
    messageId: text("message_id").notNull(),
    runId: uuid("run_id"),
    guestId: text("guest_id"),
    fromAddr: text("from_addr").notNull(),
    toAddr: text("to_addr"),
    receivedAt: ts("received_at").notNull(),
    subject: text("subject").notNull().default(""),
    raw: text("raw").notNull().default(""),
    headers: jsonb("headers")
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    cleanText: text("clean_text"),
    kind: text("kind").notNull(),
    matchedBy: text("matched_by"),
    processedAt: ts("processed_at"),
    attempts: integer("attempts").notNull().default(0),
    note: text("note"),
  },
  (t) => [uniqueIndex("inbound_msgid").on(t.messageId), index("inbound_run").on(t.runId)],
);

export const classifications = pgTable("classifications", {
  id: serial("id").primaryKey(),
  inboundId: integer("inbound_id").notNull(),
  runId: uuid("run_id"),
  model: text("model").notNull(),
  promptVersion: text("prompt_version").notNull(),
  output: jsonb("output").notNull(),
  raw: jsonb("raw"),
  confidence: integer("confidence_pct").notNull(),
  latencyMs: integer("latency_ms").notNull(),
  tokens: integer("tokens").notNull().default(0),
  rulesApplied: jsonb("rules_applied")
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'::jsonb`),
  createdAt: ts("created_at").notNull(),
});

export const audit = pgTable(
  "audit",
  {
    id: serial("id").primaryKey(),
    runId: uuid("run_id").notNull(),
    guestId: text("guest_id"),
    fromState: text("from_state"),
    toState: text("to_state"),
    reason: text("reason").notNull(),
    inboundId: integer("inbound_id"),
    /** Snapshot of the guest's RSVP fields after the transition (DATA-04 replay). */
    data: jsonb("data"),
    at: ts("at").notNull(),
  },
  (t) => [index("audit_run").on(t.runId)],
);

export const notices = pgTable(
  "notices",
  {
    id: serial("id").primaryKey(),
    runId: uuid("run_id").notNull(),
    topic: text("topic").notNull(),
    body: text("body").notNull(),
    dedupeKey: text("dedupe_key"),
    atClose: boolean("at_close").notNull().default(false),
    createdAt: ts("created_at").notNull(),
    outboundKey: text("outbound_key"),
    sentAt: ts("sent_at"),
  },
  (t) => [index("notices_run").on(t.runId), uniqueIndex("notices_dedupe").on(t.runId, t.dedupeKey)],
);

export const ticks = pgTable("ticks", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(),
  startedAt: ts("started_at").notNull(),
  finishedAt: ts("finished_at"),
  stats: jsonb("stats"),
  error: text("error"),
});

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** Simulation transport mailbox: messages "received" by the system in simulation mode. */
export const simMailbox = pgTable("sim_mailbox", {
  id: serial("id").primaryKey(),
  messageId: text("message_id").notNull(),
  fromAddr: text("from_addr").notNull(),
  toAddr: text("to_addr").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  headers: jsonb("headers")
    .$type<Record<string, string>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  receivedAt: ts("received_at").notNull(),
  fetchedAt: ts("fetched_at"),
});
