/**
 * Per-guest reply token (OUT-07, RPL-06): "<run8>.<guestid>.<hmac8>", carried in the Reply-To plus-address,
 * e.g. rsvp+1a2b3c4d.g001.9f8e7d6c@domain. The HMAC binds run and guest so tokens cannot be forged.
 */
import { createHmac } from "node:crypto";

function secret(): string {
  return process.env.TOKEN_HMAC_SECRET || "dev-only-token-secret-change-me";
}

export function runShort(runId: string): string {
  return runId.replace(/-/g, "").slice(0, 8).toLowerCase();
}

export function makeToken(runId: string, guestId: string): string {
  const gid = guestId.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  const mac = createHmac("sha256", secret())
    .update(`${runId}|${guestId.toLowerCase()}`)
    .digest("hex")
    .slice(0, 8);
  return `${runShort(runId)}.${gid}.${mac}`;
}

/** Event-level address token (unknown sender writing to the event address). */
export function eventToken(runId: string): string {
  return runShort(runId);
}

/** Extracts a token from any address of the form local+TOKEN@domain. */
export function tokenFromAddress(addr: string): string | null {
  const m = /^[^+@\s]+\+([a-z0-9._-]+)@/i.exec(addr.trim().replace(/^.*</, "").replace(/>.*$/, ""));
  return m ? m[1].toLowerCase() : null;
}

export function verifyToken(token: string, runId: string, guestId: string): boolean {
  return makeToken(runId, guestId) === token.toLowerCase();
}
