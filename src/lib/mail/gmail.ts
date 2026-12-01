/**
 * GmailTransport (MAIL_MODE=gmail): SMTP via nodemailer with a Google App Password, IMAP via imapflow.
 * Reply matching uses plus-addressing: user+<run8>.<gid>.<hmac8>@domain (OUT-07, RPL-06).
 * received time = IMAP INTERNALDATE (server time, X-73). Auto-replies/bounces are detected downstream.
 */
import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";
import nodemailer, { type Transporter } from "nodemailer";
import {
  PermanentSendError,
  TransientSendError,
  type IncomingMail,
  type MailTransport,
  type OutgoingMail,
} from "./transport";

export class GmailTransport implements MailTransport {
  readonly mode = "gmail" as const;
  private smtp: Transporter;
  private readonly local: string;
  private readonly domain: string;
  constructor(
    private readonly user: string,
    private readonly appPassword: string,
  ) {
    [this.local, this.domain] = user.split("@");
    this.smtp = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: appPassword },
    });
  }
  replyAddress(token: string): string {
    return `${this.local}+${token}@${this.domain}`;
  }
  messageIdDomain(): string {
    return this.domain;
  }
  async send(m: OutgoingMail): Promise<void> {
    try {
      await this.smtp.sendMail({
        from: { name: "Basil & Brass Events", address: this.user },
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        replyTo: m.replyTo,
        messageId: m.messageId,
        inReplyTo: m.inReplyTo,
        references: m.references,
        headers: {
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "OOF, AutoReply",
        },
      });
    } catch (e) {
      const code = (e as { responseCode?: number }).responseCode;
      if (code && code >= 500) throw new PermanentSendError(`SMTP ${code}`);
      throw new TransientSendError(code ? `SMTP ${code}` : "SMTP error");
    }
  }
  /**
   * RSVP traffic = sent to one of our plus-addresses, a reply in one of our threads (our Message-IDs), or a
   * delivery failure notice. Everything else in the mailbox is left alone (and stays unread).
   */
  isRsvpTraffic(
    env:
      | {
          to?: { address?: string }[];
          cc?: { address?: string }[];
          from?: { address?: string }[];
          inReplyTo?: string;
          subject?: string;
        }
      | undefined,
    rawHeaders: string,
  ): boolean {
    const plus = `${this.local}+`.toLowerCase();
    const addrs = [...(env?.to ?? []), ...(env?.cc ?? [])].map((a) =>
      (a.address ?? "").toLowerCase(),
    );
    if (addrs.some((a) => a.startsWith(plus))) return true;
    if (rawHeaders.toLowerCase().includes(plus)) return true;
    const ourId = /<[0-9a-f]{24}\.[0-9a-f]{8}@/i;
    if (ourId.test(env?.inReplyTo ?? "") || ourId.test(rawHeaders)) return true;
    const from = (env?.from?.[0]?.address ?? "").toLowerCase();
    return /^(mailer-daemon|postmaster)@/.test(from);
  }

  async fetchInbound(): Promise<IncomingMail[]> {
    const client = new ImapFlow({
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user: this.user, pass: this.appPassword },
      logger: false,
    });
    await client.connect();
    const out: IncomingMail[] = [];
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      // Only RSVP traffic is read and marked as read; the owner's other unread mail is never touched.
      const ours: number[] = [];
      const scan = uids.length ? uids.slice(-500).join(",") : null;
      if (scan)
        for await (const m of client.fetch(
          scan,
          { envelope: true, headers: ["references", "delivered-to", "x-original-to"] },
          { uid: true },
        )) {
          if (this.isRsvpTraffic(m.envelope, m.headers?.toString("utf8") ?? "")) ours.push(m.uid);
        }
      for (const uid of ours.slice(0, 200)) {
        const msg = await client.fetchOne(
          String(uid),
          { source: true, internalDate: true },
          { uid: true },
        );
        if (!msg || !msg.source) continue;
        const parsed: ParsedMail = await simpleParser(msg.source);
        const headers: Record<string, string> = {};
        for (const [k, v] of parsed.headers)
          headers[k.toLowerCase()] = typeof v === "string" ? v : JSON.stringify(v);
        const cal = parsed.attachments.find((a) => /text\/calendar/i.test(a.contentType));
        const toList = Array.isArray(parsed.to) ? parsed.to : parsed.to ? [parsed.to] : [];
        out.push({
          messageId: parsed.messageId ?? `<imap-${uid}@${this.domain}>`,
          from: parsed.from?.value[0]?.address ?? "",
          to: toList.flatMap((t) => t.value.map((v) => v.address ?? "")),
          subject: parsed.subject ?? "",
          text: parsed.text ?? "",
          headers,
          receivedAt:
            msg.internalDate instanceof Date
              ? msg.internalDate
              : new Date(String(msg.internalDate)),
          inReplyTo: parsed.inReplyTo,
          references: Array.isArray(parsed.references)
            ? parsed.references
            : parsed.references
              ? [parsed.references]
              : undefined,
          calendar: cal ? cal.content.toString("utf8") : undefined,
        });
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      }
    } finally {
      lock.release();
      await client.logout();
    }
    return out;
  }
}
