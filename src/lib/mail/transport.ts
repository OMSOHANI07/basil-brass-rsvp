/**
 * MailTransport: pluggable delivery (spec 3.6). ONLY mail/guard.ts may call send().
 * Implementations: SimulationTransport (DB mailbox, default), GmailTransport (SMTP + IMAP, mail/gmail.ts),
 * FakeTransport (in-memory, tests).
 */
import { and, asc, isNull, eq } from "drizzle-orm";
import { simMailbox } from "../store/schema";
import type { Db } from "../store/types";
import type { MailMode } from "../types";

export type OutgoingMail = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  messageId: string;
  inReplyTo?: string;
  references?: string[];
};

export type IncomingMail = {
  messageId: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  headers: Record<string, string>;
  /** Server received time (IMAP INTERNALDATE in gmail mode, X-73). */
  receivedAt: Date;
  inReplyTo?: string;
  references?: string[];
  calendar?: string;
};

export class TransientSendError extends Error {
  constructor(message = "transient send failure") {
    super(message);
    this.name = "TransientSendError";
  }
}
export class PermanentSendError extends Error {
  constructor(message = "permanent send failure") {
    super(message);
    this.name = "PermanentSendError";
  }
}

export interface MailTransport {
  readonly mode: MailMode;
  /** Address guests reply to; carries the per-guest token (OUT-07, RPL-06). */
  replyAddress(token: string): string;
  /** Domain used in generated Message-IDs. */
  messageIdDomain(): string;
  send(mail: OutgoingMail, db: Db): Promise<void>;
  fetchInbound(db: Db): Promise<IncomingMail[]>;
}

/** Simulation: the outbound table IS the sent mail; replies are typed in the in-app guest inbox. */
export class SimulationTransport implements MailTransport {
  readonly mode = "simulation" as const;
  replyAddress(token: string): string {
    return `rsvp+${token}@basil-brass.test`;
  }
  messageIdDomain(): string {
    return "basil-brass.test";
  }
  async send(): Promise<void> {
    /* recorded by the guard in the outbound table */
  }
  async fetchInbound(db: Db): Promise<IncomingMail[]> {
    const rows = await db
      .select()
      .from(simMailbox)
      .where(isNull(simMailbox.fetchedAt))
      .orderBy(asc(simMailbox.receivedAt), asc(simMailbox.id))
      .limit(500);
    const out: IncomingMail[] = rows.map((r) => ({
      messageId: r.messageId,
      from: r.fromAddr,
      to: [r.toAddr],
      subject: r.subject,
      text: r.body,
      headers: r.headers,
      receivedAt: r.receivedAt,
      inReplyTo: r.headers["in-reply-to"],
      references: r.headers["references"]?.split(/\s+/).filter(Boolean),
      calendar: r.headers["x-sim-calendar"],
    }));
    for (const r of rows) {
      await db
        .update(simMailbox)
        .set({ fetchedAt: r.receivedAt })
        .where(and(eq(simMailbox.id, r.id), isNull(simMailbox.fetchedAt)));
    }
    return out;
  }
}

type FailRule = {
  match: (m: OutgoingMail) => boolean;
  kind: "transient" | "permanent";
  times: number;
};

/** In-memory transport for unit tests: records every message, can inject failures. */
export class FakeTransport implements MailTransport {
  readonly mode = "fake" as const;
  sent: OutgoingMail[] = [];
  private inbox: IncomingMail[] = [];
  private rules: FailRule[] = [];
  fetchFails = 0;
  replyAddress(token: string): string {
    return `rsvp+${token}@bb.test`;
  }
  messageIdDomain(): string {
    return "bb.test";
  }
  failWhen(match: (m: OutgoingMail) => boolean, kind: "transient" | "permanent", times = 1): void {
    this.rules.push({ match, kind, times });
  }
  async send(mail: OutgoingMail): Promise<void> {
    const rule = this.rules.find((r) => r.times > 0 && r.match(mail));
    if (rule) {
      rule.times--;
      throw rule.kind === "transient"
        ? new TransientSendError("421 try again later")
        : new PermanentSendError("550 no such user");
    }
    this.sent.push(mail);
  }
  deliver(m: IncomingMail): void {
    this.inbox.push(m);
  }
  async fetchInbound(): Promise<IncomingMail[]> {
    if (this.fetchFails > 0) {
      this.fetchFails--;
      throw new Error("inbox unavailable");
    }
    const out = this.inbox;
    this.inbox = [];
    return out;
  }
  /** Messages delivered but not yet fetched (scenario helpers deliver only "arrived" mail). */
  pending(): number {
    return this.inbox.length;
  }
}
