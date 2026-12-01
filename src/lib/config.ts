/**
 * Every threshold and feature flag, with the defaults from the build spec (v1.1).
 * Business logic reads config from here; nothing else hard-codes these numbers.
 */

export type FeatureFlags = {
  /** F-01 RSVP acknowledgement email (off). */
  F01_ACK: boolean;
  /** F-02 upload acknowledgement to host (off). */
  F02_UPLOAD_ACK: boolean;
  /** F-03 seat confirmation at close (off). */
  F03_CONFIRM: boolean;
  /** F-04 live host dashboard (ON for this build). */
  F04_DASHBOARD: boolean;
  /** F-05 caterer-ready summary for the host (off). */
  F05_CATERER_SUMMARY: boolean;
  /** F-06 allergy highlight notice (off). */
  F06_ALLERGY_NOTICE: boolean;
  /** F-07 CSV export of the final report (ON for this build: download in UI; not attached to email). */
  F07_CSV: boolean;
  /** F-08 notes block after the dietary block (off). */
  F08_NOTES: boolean;
  /** F-09 late-reply notices (on). */
  F09_LATE_NOTICE: boolean;
  /** F-10 VIP soft alerts (on). */
  F10_VIP_SOFT_ALERTS: boolean;
  /** F-11 waitlist promotion (off). */
  F11_PROMOTION: boolean;
  /** F-12 host commands by email (off). */
  F12_HOST_COMMANDS: boolean;
  /** F-13 seat hold for unreplied VIPs (off). */
  F13_VIP_HOLD: boolean;
  /** F-14 deadline extension (off). */
  F14_EXTENSION: boolean;
  /** F-15 dry-run / preview mode (ON). */
  F15_PREVIEW: boolean;
  /** F-16 simulation mode (ON). */
  F16_SIMULATION: boolean;
  /** F-17 human review queue (off). */
  F17_REVIEW_QUEUE: boolean;
  /** F-18 plus-one names (off). */
  F18_PLUS_ONE_NAMES: boolean;
  /** F-19 calendar invite (off). */
  F19_ICS: boolean;
  /** F-20 multilingual emails (off). */
  F20_MULTILINGUAL: boolean;
  /** F-21 cross-event suppression (off). */
  F21_CROSS_EVENT_SUPPRESSION: boolean;
  /** F-22 no-show analytics (off). */
  F22_NO_SHOW: boolean;
  /** F-23 accuracy tracking (off). */
  F23_ACCURACY: boolean;
  /** F-24 fuzzy duplicate warning (on, warning only). */
  F24_FUZZY_DUPLICATES: boolean;
  /** F-25 bounce recovery (off). */
  F25_BOUNCE_RECOVERY: boolean;
  /** F-27 LLM cost monitor (on). */
  F27_COST_MONITOR: boolean;
  /** F-28 template editor (off). */
  F28_TEMPLATE_EDITOR: boolean;
  /** F-29 audit export (ON). */
  F29_AUDIT_EXPORT: boolean;
  /** F-30 daily digest (off). */
  F30_DAILY_DIGEST: boolean;
};

export type Config = {
  CONFIDENCE_THRESHOLD: number;
  PLUS_ONE_FLAG: number;
  MAX_REMINDERS: number;
  MAX_CLARIFICATIONS: number;
  SHORT_GAP_WARNING_MIN: number;
  OWNER_WINDOW_EXPECTATION_MIN: number;
  NOTICE_BATCH_MINUTES: number;
  SEND_RETRY_BACKOFF_MIN: number[];
  LLM_MAX_RETRIES: number;
  CLOCK_SKEW_LOG_SECONDS: number;
  /** IN-02 sheet aliases (compared after lower-casing and trimming). */
  GUEST_SHEET_NAMES: string[];
  EVENT_SHEET_NAMES: string[];
  /** IN-03 / TC-V17: extra header aliases (normalised form -> canonical). Empty by default. */
  HEADER_ALIASES: Record<string, string>;
  VIP_TRUE: string[];
  VIP_FALSE: string[];
  MAX_EMAILS_PER_DAY: number;
  MAX_GUESTS_PER_EVENT: number;
  UPLOADS_PER_IP_PER_HOUR: number;
  /** Max inbound messages processed per event per tick (batching for function time limits). */
  INBOUND_BATCH: number;
  /** Max outbound sends per tick (batching). */
  SEND_BATCH: number;
  TIMEZONE: string;
  flags: FeatureFlags;
};

export const DEFAULT_FLAGS: FeatureFlags = {
  F01_ACK: false,
  F02_UPLOAD_ACK: false,
  F03_CONFIRM: false,
  F04_DASHBOARD: true,
  F05_CATERER_SUMMARY: false,
  F06_ALLERGY_NOTICE: false,
  F07_CSV: true,
  F08_NOTES: false,
  F09_LATE_NOTICE: true,
  F10_VIP_SOFT_ALERTS: true,
  F11_PROMOTION: false,
  F12_HOST_COMMANDS: false,
  F13_VIP_HOLD: false,
  F14_EXTENSION: false,
  F15_PREVIEW: true,
  F16_SIMULATION: true,
  F17_REVIEW_QUEUE: false,
  F18_PLUS_ONE_NAMES: false,
  F19_ICS: false,
  F20_MULTILINGUAL: false,
  F21_CROSS_EVENT_SUPPRESSION: false,
  F22_NO_SHOW: false,
  F23_ACCURACY: false,
  F24_FUZZY_DUPLICATES: true,
  F25_BOUNCE_RECOVERY: false,
  F27_COST_MONITOR: true,
  F28_TEMPLATE_EDITOR: false,
  F29_AUDIT_EXPORT: true,
  F30_DAILY_DIGEST: false,
};

export const DEFAULT_CONFIG: Config = {
  CONFIDENCE_THRESHOLD: 0.8,
  PLUS_ONE_FLAG: 5,
  MAX_REMINDERS: 2,
  MAX_CLARIFICATIONS: 1,
  SHORT_GAP_WARNING_MIN: 5,
  OWNER_WINDOW_EXPECTATION_MIN: 120,
  NOTICE_BATCH_MINUTES: 15,
  SEND_RETRY_BACKOFF_MIN: [1, 2, 4, 8],
  LLM_MAX_RETRIES: 2,
  CLOCK_SKEW_LOG_SECONDS: 60,
  GUEST_SHEET_NAMES: ["guests", "guest list", "guest"],
  EVENT_SHEET_NAMES: ["event", "event details", "events"],
  HEADER_ALIASES: {},
  VIP_TRUE: ["yes", "y", "true", "1", "vip", "x"],
  VIP_FALSE: ["no", "n", "false", "0", ""],
  MAX_EMAILS_PER_DAY: 450,
  MAX_GUESTS_PER_EVENT: 150,
  UPLOADS_PER_IP_PER_HOUR: 10,
  INBOUND_BATCH: 200,
  SEND_BATCH: 400,
  TIMEZONE: "Asia/Kolkata",
  flags: DEFAULT_FLAGS,
};

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** FEATURES env var, e.g. "F01_ACK,F03_CONFIRM", switches spec features on in a deployment. */
function envFlags(): Partial<FeatureFlags> {
  const out: Partial<FeatureFlags> = {};
  for (const name of (process.env.FEATURES ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    if (name in DEFAULT_FLAGS) (out as Record<string, boolean>)[name] = true;
  }
  return out;
}

/** Runtime config: spec defaults plus the operational caps from the environment. */
export function loadConfig(overrides: Partial<Config> = {}): Config {
  return {
    ...DEFAULT_CONFIG,
    MAX_EMAILS_PER_DAY: intEnv("MAX_EMAILS_PER_DAY", DEFAULT_CONFIG.MAX_EMAILS_PER_DAY),
    MAX_GUESTS_PER_EVENT: intEnv("MAX_GUESTS_PER_EVENT", DEFAULT_CONFIG.MAX_GUESTS_PER_EVENT),
    ...overrides,
    flags: { ...DEFAULT_FLAGS, ...envFlags(), ...(overrides.flags ?? {}) },
  };
}
