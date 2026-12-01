export const GUEST_STATES = [
  "PENDING",
  "INVITED",
  "ATTENDING_INTENT",
  "DECLINED",
  "OPTED_OUT",
  "UNCLEAR_PENDING",
  "AWAITING_CLARIFICATION",
  "UNCLEAR_FINAL",
] as const;
export type GuestState = (typeof GUEST_STATES)[number];

export const FINAL_STATUSES = ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"] as const;
export type FinalStatus = (typeof FINAL_STATUSES)[number];

export const EMAIL_TYPES = [
  "INVITE",
  "REMINDER",
  "CLARIFY",
  "WAITLIST",
  "PARTIAL",
  "ACK",
  "CONFIRM",
  "ESCALATION",
  "FINAL_REPORT",
  "NOTICE",
  "REJECTED",
] as const;
export type EmailType = (typeof EMAIL_TYPES)[number];

export const GUEST_EMAIL_TYPES: EmailType[] = [
  "INVITE",
  "REMINDER",
  "CLARIFY",
  "WAITLIST",
  "PARTIAL",
  "ACK",
  "CONFIRM",
];

export type EventStatus = "ACTIVE" | "CLOSED";
export type MailMode = "simulation" | "gmail" | "fake";

export const DIET_CODES = [
  "VEGETARIAN",
  "VEGAN",
  "JAIN",
  "EGGETARIAN",
  "HALAL",
  "KOSHER",
  "GLUTEN_FREE",
  "LACTOSE_FREE",
  "NUT_ALLERGY",
  "SHELLFISH_ALLERGY",
  "DIABETIC",
  "NONE",
] as const;
export type DietCode = (typeof DIET_CODES)[number] | `OTHER:${string}`;

export type Person = { who: string; diet: string[] };
export type InboundKind = "REPLY" | "AUTO" | "BOUNCE" | "UNMATCHED" | "LATE" | "HOST" | "DUPLICATE";

export type ClarifyQuestion = "attendance" | "party" | "both";
