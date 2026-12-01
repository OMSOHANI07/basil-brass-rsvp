/**
 * Verifies Gmail credentials before going live: SMTP login and IMAP login only. Sends no email at all. Reads GMAIL_USER / GMAIL_APP_PASSWORD from the
 * environment or .env.local. Usage: pnpm gmail:check
 */
import { existsSync, readFileSync } from "node:fs";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

for (const f of [".env.local", ".env"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

async function main() {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
  if (!user || !pass) throw new Error("Set GMAIL_USER and GMAIL_APP_PASSWORD first.");
  if (!/^[a-z]{16}$/.test(pass))
    console.warn(
      "Warning: a Google App Password is 16 lowercase letters; this does not look like one.",
    );
  const smtp = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
  });
  await smtp.verify();
  console.log("SMTP login: OK");
  const imap = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
  });
  await imap.connect();
  const status = await imap.status("INBOX", { messages: true });
  await imap.logout();
  console.log(
    `IMAP login: OK (${status ? status.messages : "?"} messages in INBOX, nothing was changed)`,
  );
  console.log("Gmail is ready. No email was sent by this check.");
}
main().catch((e) => {
  console.error("Gmail check FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
