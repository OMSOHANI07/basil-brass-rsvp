ALTER TABLE "guests" ADD COLUMN "ack_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guests" ADD COLUMN "acks_sent" integer DEFAULT 0 NOT NULL;