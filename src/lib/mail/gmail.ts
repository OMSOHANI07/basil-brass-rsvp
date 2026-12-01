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
      for (const uid of uids.slice(0, 200)) {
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
