/** Appendix C.1 output schema, validated with zod. */
import { z } from "zod";
import { DIET_CODES } from "../types";

export const INTENTS = ["ATTENDING", "DECLINED", "UNCLEAR", "NOT_AN_RSVP"] as const;
export type Intent = (typeof INTENTS)[number];

export const PersonSchema = z.object({
  who: z.string().min(1).max(40),
  diet: z.array(z.string().min(1).max(80)).max(6),
});

export const ClassificationSchema = z.object({
  intent: z.enum(INTENTS),
  plus_ones: z.number().int().min(0).max(500).nullable(),
  party_size_clear: z.boolean(),
  attendance_clear: z.boolean(),
  people: z.array(PersonSchema).max(60),
  opt_out: z.boolean(),
  auto_reply: z.boolean(),
  mentions_other_guests: z.boolean(),
  question_for_host: z.string().max(500).nullable(),
  suspicious_instructions: z.boolean(),
  confidence: z.number().min(0).max(1),
  evidence: z.string().max(400),
});

export type Classification = z.infer<typeof ClassificationSchema>;

/** JSON schema handed to Gemini (responseSchema), mirroring Appendix C. */
export const GEMINI_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    plus_ones: { type: "integer", nullable: true, minimum: 0 },
    party_size_clear: { type: "boolean" },
    attendance_clear: { type: "boolean" },
    people: {
      type: "array",
      items: {
        type: "object",
        properties: {
          who: { type: "string" },
          diet: { type: "array", items: { type: "string" } },
        },
        required: ["who", "diet"],
      },
    },
    opt_out: { type: "boolean" },
    auto_reply: { type: "boolean" },
    mentions_other_guests: { type: "boolean" },
    question_for_host: { type: "string", nullable: true },
    suspicious_instructions: { type: "boolean" },
    confidence: { type: "number" },
    evidence: { type: "string" },
  },
  required: [
    "intent",
    "plus_ones",
    "party_size_clear",
    "attendance_clear",
    "people",
    "opt_out",
    "auto_reply",
    "mentions_other_guests",
    "question_for_host",
    "suspicious_instructions",
    "confidence",
    "evidence",
  ],
} as const;

const KNOWN = new Set<string>(DIET_CODES);

const DIET_SYNONYMS: Record<string, string> = {
  VEG: "VEGETARIAN",
  VEGGIE: "VEGETARIAN",
  PURE_VEG: "VEGETARIAN",
  EGG: "EGGETARIAN",
  GLUTENFREE: "GLUTEN_FREE",
  GLUTEN: "GLUTEN_FREE",
  CELIAC: "GLUTEN_FREE",
  LACTOSE: "LACTOSE_FREE",
  DAIRY_FREE: "LACTOSE_FREE",
  LACTOSE_INTOLERANT: "LACTOSE_FREE",
  NUT: "NUT_ALLERGY",
  NUTS: "NUT_ALLERGY",
  PEANUT_ALLERGY: "NUT_ALLERGY",
  TREE_NUT_ALLERGY: "NUT_ALLERGY",
  SHELLFISH: "SHELLFISH_ALLERGY",
  SEAFOOD_ALLERGY: "SHELLFISH_ALLERGY",
  DIABETES: "DIABETIC",
  SUGAR_FREE: "DIABETIC",
  NO_RESTRICTIONS: "NONE",
  ANYTHING: "NONE",
  NON_VEG: "NONE",
  NONVEG: "NONE",
};

/** RPL-05: normalise to the fixed codes or OTHER:<short text>. */
export function normaliseDiet(code: string): string {
  const raw = code.trim();
  if (/^other\s*:/i.test(raw)) {
    const text = raw
      .replace(/^other\s*:\s*/i, "")
      .trim()
      .toLowerCase()
      .slice(0, 40);
    return text ? `OTHER:${text}` : "NONE";
  }
  const up = raw.toUpperCase().replace(/[\s-]+/g, "_");
  if (KNOWN.has(up)) return up;
  if (DIET_SYNONYMS[up]) return DIET_SYNONYMS[up];
  return `OTHER:${raw.toLowerCase().slice(0, 40)}`;
}
