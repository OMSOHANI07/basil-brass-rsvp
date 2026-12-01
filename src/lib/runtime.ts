/** Builds the production Ctx from environment variables (server only). */
import { SystemClock } from "./clock";
import { loadConfig } from "./config";
import type { Ctx } from "./context";
import { RuleWrappedClassifier, type ModelClient } from "./interpret/classifier";
import { GeminiModel } from "./interpret/gemini";
import { PROMPT_VERSION } from "./interpret/prompt";
import { ConsoleLogger } from "./log";
import { GmailTransport } from "./mail/gmail";
import { SimulationTransport, type MailTransport } from "./mail/transport";
import { getDb } from "./store/db";

class UnavailableModel implements ModelClient {
  readonly name = "unavailable";
  readonly promptVersion = PROMPT_VERSION;
  async generate(): Promise<never> {
    throw new Error("GEMINI_API_KEY is not set");
  }
}

export function mailMode(): "simulation" | "gmail" {
  return process.env.MAIL_MODE === "gmail" &&
    process.env.GMAIL_USER &&
    process.env.GMAIL_APP_PASSWORD
    ? "gmail"
    : "simulation";
}

/** MAIL_MODE=gmail was requested but GMAIL_USER / GMAIL_APP_PASSWORD are missing: refuse to start events. */
export function emailMisconfigured(): boolean {
  return process.env.MAIL_MODE === "gmail" && mailMode() !== "gmail";
}

let transport: MailTransport | null = null;

export async function getCtx(): Promise<Ctx> {
  const config = loadConfig();
  if (!transport) {
    transport =
      mailMode() === "gmail"
        ? new GmailTransport(
            process.env.GMAIL_USER!,
            process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, ""),
          )
        : new SimulationTransport();
  }
  const key = process.env.GEMINI_API_KEY;
  return {
    db: await getDb(),
    clock: new SystemClock(),
    transport,
    classifier: new RuleWrappedClassifier(
      key ? new GeminiModel(key) : new UnavailableModel(),
      config,
    ),
    config,
    log: new ConsoleLogger(),
  };
}
