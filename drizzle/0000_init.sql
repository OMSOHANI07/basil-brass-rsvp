CREATE TABLE "audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"guest_id" text,
	"from_state" text,
	"to_state" text,
	"reason" text NOT NULL,
	"inbound_id" integer,
	"data" jsonb,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "classifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"inbound_id" integer NOT NULL,
	"run_id" uuid,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"output" jsonb NOT NULL,
	"raw" jsonb,
	"confidence_pct" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"tokens" integer DEFAULT 0 NOT NULL,
	"rules_applied" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"run_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"event_name" text NOT NULL,
	"capacity" integer NOT NULL,
	"host_email" text NOT NULL,
	"gap_min" integer NOT NULL,
	"gap_defaulted" boolean DEFAULT false NOT NULL,
	"window_min" integer NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"mail_mode" text DEFAULT 'simulation' NOT NULL,
	"upload_id" uuid,
	"uploaded_at" timestamp with time zone NOT NULL,
	"t0" timestamp with time zone,
	"close_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"finalized_at" timestamp with time zone,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"report_text" text,
	"report_sent_at" timestamp with time zone,
	"free_seats" integer,
	"clock_offset_ms" bigint DEFAULT 0 NOT NULL,
	"last_notice_flush_at" timestamp with time zone,
	"paused_reason" text,
	"operator_alert" text,
	"llm_tokens" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "guests" (
	"run_id" uuid NOT NULL,
	"guest_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"roster_index" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_norm" text NOT NULL,
	"vip" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'PENDING' NOT NULL,
	"final_status" text,
	"plus_ones" integer,
	"seated" integer,
	"waitlisted_plus_ones" integer,
	"people" jsonb,
	"reply_time" timestamp with time zone,
	"first_reply_at" timestamp with time zone,
	"reminders_sent" integer DEFAULT 0 NOT NULL,
	"last_email_at" timestamp with time zone,
	"invite_sent_at" timestamp with time zone,
	"invite_message_id" text,
	"clarification_sent" boolean DEFAULT false NOT NULL,
	"clarify_question" text,
	"suppressed" boolean DEFAULT false NOT NULL,
	"suppressed_at" timestamp with time zone,
	"bounced" boolean DEFAULT false NOT NULL,
	"reply_token" text NOT NULL,
	"last_reply_text" text,
	"llm_failed" boolean DEFAULT false NOT NULL,
	CONSTRAINT "guests_run_id_guest_id_pk" PRIMARY KEY("run_id","guest_id")
);
--> statement-breakpoint
CREATE TABLE "inbound" (
	"id" serial PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"run_id" uuid,
	"guest_id" text,
	"from_addr" text NOT NULL,
	"to_addr" text,
	"received_at" timestamp with time zone NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"raw" text DEFAULT '' NOT NULL,
	"headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"clean_text" text,
	"kind" text NOT NULL,
	"matched_by" text,
	"processed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "notices" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"body" text NOT NULL,
	"dedupe_key" text,
	"at_close" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"outbound_key" text,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "outbound" (
	"id" serial PRIMARY KEY NOT NULL,
	"idempotency_key" text NOT NULL,
	"run_id" uuid,
	"upload_id" uuid,
	"event_id" text NOT NULL,
	"guest_id" text NOT NULL,
	"type" text NOT NULL,
	"seq" integer DEFAULT 1 NOT NULL,
	"to_addr" text NOT NULL,
	"reply_to" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"html" text,
	"message_id" text NOT NULL,
	"in_reply_to" text,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "sim_mailbox" (
	"id" serial PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"from_addr" text NOT NULL,
	"to_addr" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"headers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ticks" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"stats" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"event_id" text,
	"event_name" text,
	"host_email" text,
	"accepted" boolean NOT NULL,
	"run_id" uuid,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"guest_count" integer DEFAULT 0 NOT NULL,
	"host_notified" boolean DEFAULT false NOT NULL,
	"ip_hash" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "audit_run" ON "audit" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "events_active_event_id" ON "events" USING btree ("event_id") WHERE status = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "events_status" ON "events" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "guests_reply_token" ON "guests" USING btree ("reply_token");--> statement-breakpoint
CREATE INDEX "guests_email_norm" ON "guests" USING btree ("email_norm");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_msgid" ON "inbound" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "inbound_run" ON "inbound" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "notices_run" ON "notices" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notices_dedupe" ON "notices" USING btree ("run_id","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "outbound_idem" ON "outbound" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "outbound_run" ON "outbound" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "outbound_msgid" ON "outbound" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "outbound_sent_at" ON "outbound" USING btree ("sent_at");