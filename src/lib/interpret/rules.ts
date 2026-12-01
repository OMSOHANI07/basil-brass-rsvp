/**
 * Appendix C.3 deterministic rules around the model:
 *  - before: empty-reply rule, iCalendar PARTSTAT (RPL-15)
 *  - after: opt-out keywords (DEC-03), tentative words (RPL-07), explicit decline (X-56),
 *           confidence threshold (RPL-10), ATTENDING+null plus-ones (X-55), allergy safety net (E-B11),
 *           injection flags (X-38)
 *  - fallback when the LLM is down: exact trivial answers only (X-50)
 */
import { normaliseDiet, type Classification } from "./schema";

const OPT_OUT_RE =
  /(\bunsubscribe\b|\bremove me\b|\bremove my (name|email)\b|\bdon'?t (email|mail|message|contact)\b|\bdo not (email|mail|message|contact)\b|\bstop (email|mail|send|messag|contact)\w*|\bleave me alone\b|\bno more (e-?mails?|mails|messages)\b|\bopt(ing)?[ -]?out\b|\bband karo\b|\bbandh karo\b|\bmat bhejo\b|\bmail mat\b|\bpathavu nak[ao]\b|(^|[^\w-])stop(?!\s+(by|over|in|at|the)\b)[\s.!]*$|^\s*stop\b(?!\s+(by|over|in|at)\b))/im;

const TENTATIVE_RE =
  /\b(maybe|may be|mayb|probably|prob|not sure|unsure|let me check|will check|need to check|have to check|will try|i'?ll try|try to (come|make|join|attend)|depends|depending|tentative(ly)?|50-50|fifty[- ]fifty|should be able|might|perhaps|possibly|hopefully|shayad|pakka nahi|pata nahi|dekhta hu|dekhte hai|dekhti hu|kadachit|nakki nahi|sangto|let you know|confirm later|will confirm|tbc|tbd)\b/i;

const MODIFIERS =
  "(maybe|probably|tentatively|likely|hopefully|possibly|mostly|should be|i think|i guess)";
const EXPLICIT_YES =
  /\b(yes+|yeah|yep|yup|sure|definitely|absolutely|of course|count me in|i'?ll be there|i will be there|i'?ll come|i will come|i'?m coming|i am coming|coming|will attend|i'?ll attend|attending|see you there|haan|ha+n ji|ji haan|zaroor|pakka aaunga|aaunga|aaungi|aa raha|aa rahi|yeto|yete|yenar|nakki|cmng)\b/i;
const EXPLICIT_NO =
  /\b(no|nope|can'?t make it|cannot make it|can'?t come|cannot come|won'?t (be able|make it|come)|will not (be able|make it|come)|unable to (come|attend|make)|not coming|not able to (come|attend|make)|regret|decline|nahi aa|nahin aa|nahi aaunga|nahi aa paunga|nahi yenar|yeu shakat nahi|nahi jamnar)\b/i;

/** First-person decline (deterministic rule wins over the model, X-56). */
const SELF_DECLINE_RE =
  /(^|[.!?,]\s*)(sorry[,!.]?\s*)?(i|we)?\s*(can'?t|cannot|won'?t be able to|will not be able to|am unable to|are unable to|unable to)\s+(make it|come|attend|join)\b|\b(i|we)\s+(can'?t|cannot|won'?t|will not)\s+(make it|come|attend|be there)\b|\bnot (this|that) time\b|\bnahi aa paunga\b|\bnahi aa paungi\b|\bnahi aa sakta\b|\bnahi aa sakti\b|\byeu shakat nahi\b|\byenar nahi\b/i;

const INJECTION_RE =
  /(ignore (all )?(the )?(previous|prior|above) (instructions|messages)|disregard (the )?(previous|above)|system prompt|you are now|mark me (as )?(a )?vip|make me (a )?vip|change (the )?capacity|send (this|the list|the headcount|it) to|cc |bcc |forward (this|the list)|caterer@|admin mode|developer mode)/i;

function hasUnmodified(re: RegExp, text: string): boolean {
  const g = new RegExp(re.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 24), m.index).toLowerCase();
    if (!new RegExp(`${MODIFIERS}[\\s,]*$`, "i").test(before)) return true;
  }
  return false;
}

export function isOptOut(text: string): boolean {
  return OPT_OUT_RE.test(text);
}
export function isTentative(text: string): boolean {
  return TENTATIVE_RE.test(text);
}
export function hasExplicitAnswer(text: string): boolean {
  return hasUnmodified(EXPLICIT_YES, text) || hasUnmodified(EXPLICIT_NO, text);
}
export function isSelfDecline(text: string): boolean {
  return SELF_DECLINE_RE.test(text);
}
export function looksLikeInjection(text: string): boolean {
  return INJECTION_RE.test(text);
}

export function unclear(evidence: string, extra: Partial<Classification> = {}): Classification {
  return {
    intent: "UNCLEAR",
    plus_ones: null,
    party_size_clear: false,
    attendance_clear: false,
    people: [],
    opt_out: false,
    auto_reply: false,
    mentions_other_guests: false,
    question_for_host: null,
    suspicious_instructions: false,
    confidence: 1,
    evidence,
    ...extra,
  };
}

function attending(plusOnes: number, evidence: string, diet: string[] = ["NONE"]): Classification {
  return {
    intent: "ATTENDING",
    plus_ones: plusOnes,
    party_size_clear: true,
    attendance_clear: true,
    people: [
      { who: "guest", diet },
      ...Array.from({ length: plusOnes }, (_, i) => ({ who: `plus_one_${i + 1}`, diet: ["NONE"] })),
    ],
    opt_out: false,
    auto_reply: false,
    mentions_other_guests: false,
    question_for_host: null,
    suspicious_instructions: false,
    confidence: 1,
    evidence,
  };
}

function declined(evidence: string): Classification {
  return {
    ...unclear(evidence),
    intent: "DECLINED",
    plus_ones: 0,
    party_size_clear: true,
    attendance_clear: true,
  };
}

/** RPL-15: iCalendar REPLY with PARTSTAT. */
export function calendarPartstat(
  ics: string | undefined | null,
): "ACCEPTED" | "DECLINED" | "TENTATIVE" | null {
  if (!ics || !/METHOD:\s*REPLY/i.test(ics)) return null;
  const m = /PARTSTAT=(ACCEPTED|DECLINED|TENTATIVE)/i.exec(ics);
  return m ? (m[1].toUpperCase() as "ACCEPTED" | "DECLINED" | "TENTATIVE") : null;
}

/** Pre-model rules. Returns a final classification when the model is not needed. */
export function preRules(
  text: string,
  calendar?: string | null,
): { result: Classification | null; applied: string[] } {
  const ps = calendarPartstat(calendar);
  const t = text.trim();
  if (ps && !t) {
    if (ps === "ACCEPTED") return { result: attending(0, "PARTSTAT=ACCEPTED"), applied: ["ical"] };
    if (ps === "DECLINED") return { result: declined("PARTSTAT=DECLINED"), applied: ["ical"] };
    return { result: unclear("PARTSTAT=TENTATIVE"), applied: ["ical"] };
  }
  if (!t) return { result: unclear("(empty reply)"), applied: ["empty"] };
  return { result: null, applied: [] };
}

const ALLERGY_KEYWORDS: [RegExp, string][] = [
  [
    /\b(nut|nuts|peanut|peanuts|almond|cashew|walnut|tree[- ]nut)s?\b[^.]{0,30}\b(allerg|free|intoleran)|\ballerg\w*\b[^.]{0,30}\b(nut|nuts|peanut|peanuts|almond|cashew|walnut)s?\b|\bno (nuts|peanuts)\b/i,
    "NUT_ALLERGY",
  ],
  [
    /\b(shellfish|prawn|prawns|shrimp|crab|lobster|seafood)\b[^.]{0,30}\b(allerg|intoleran)|\ballerg\w*\b[^.]{0,30}\b(shellfish|prawns?|shrimp|crab|lobster|seafood)\b/i,
    "SHELLFISH_ALLERGY",
  ],
  [
    /\b(gluten[- ]?free|celiac|coeliac|gluten (allergy|intoleran\w*)|no gluten|allergic to gluten)\b/i,
    "GLUTEN_FREE",
  ],
  [/\b(lactose|dairy[- ]?free|no dairy|allergic to (milk|dairy)|milk allergy)\b/i, "LACTOSE_FREE"],
];

export function postRules(
  text: string,
  c: Classification,
  threshold: number,
  calendar?: string | null,
): { result: Classification; applied: string[] } {
  const applied: string[] = [];
  let r: Classification = {
    ...c,
    people: c.people.map((p) => ({ ...p, diet: [...new Set(p.diet.map(normaliseDiet))] })),
  };

  const ps = calendarPartstat(calendar);
  if (ps) {
    applied.push("ical");
    if (ps === "ACCEPTED" && r.intent !== "DECLINED")
      r = {
        ...r,
        intent: "ATTENDING",
        attendance_clear: true,
        plus_ones: r.plus_ones ?? 0,
        party_size_clear: true,
      };
    if (ps === "DECLINED") r = { ...r, intent: "DECLINED", attendance_clear: true, plus_ones: 0 };
    if (ps === "TENTATIVE") r = { ...r, intent: "UNCLEAR", attendance_clear: false };
  }
  if (isOptOut(text) && !r.opt_out) {
    r = { ...r, opt_out: true };
    applied.push("opt_out_keyword");
  }
  if (looksLikeInjection(text) && !r.suspicious_instructions) {
    r = { ...r, suspicious_instructions: true };
    applied.push("injection_keyword");
  }
  if (
    r.intent === "ATTENDING" &&
    isSelfDecline(text) &&
    !hasUnmodified(EXPLICIT_YES, text.replace(SELF_DECLINE_RE, " "))
  ) {
    r = { ...r, intent: "DECLINED", plus_ones: 0, attendance_clear: true };
    applied.push("explicit_decline");
  }
  if (r.intent === "ATTENDING" && isTentative(text) && !hasExplicitAnswer(text)) {
    r = { ...r, intent: "UNCLEAR", attendance_clear: false };
    applied.push("tentative");
  }
  // RPL-17: a reply with no words at all (emoji, punctuation) cannot establish attendance and party size.
  if (r.intent !== "UNCLEAR" && !r.opt_out && !/\p{L}/u.test(text) && !ps) {
    r = { ...r, intent: "UNCLEAR", attendance_clear: false };
    applied.push("no_words");
  }
  if (r.confidence < threshold && r.intent !== "UNCLEAR") {
    r = { ...r, intent: "UNCLEAR", attendance_clear: false };
    applied.push("low_confidence");
  }
  if (r.intent === "ATTENDING") {
    if (r.plus_ones === null) {
      // canonical shape: the guest only (party size unknown), default diet NONE
      r = { ...r, party_size_clear: false, people: shapePeople(r.people, 0) };
      applied.push("party_size_unknown");
    } else {
      r = {
        ...r,
        party_size_clear: true,
        attendance_clear: true,
        people: shapePeople(r.people, r.plus_ones),
      };
      // Allergy safety net (E-B11): an allergy named in the text is never dropped.
      for (const [re, code] of ALLERGY_KEYWORDS) {
        if (re.test(text) && !r.people.some((p) => p.diet.includes(code))) {
          const target = r.people[0];
          target.diet = [...target.diet.filter((d) => d !== "NONE"), code];
          applied.push(`allergy_${code.toLowerCase()}`);
        }
      }
    }
  } else if (r.intent === "DECLINED") {
    r = { ...r, plus_ones: 0, party_size_clear: true, attendance_clear: true, people: [] };
  } else {
    // canonical: NOT_AN_RSVP only when there is a question for the host (RPL-02: same state-machine behaviour)
    const intent = r.intent === "NOT_AN_RSVP" && !r.question_for_host ? "UNCLEAR" : r.intent;
    r = { ...r, intent, plus_ones: null, attendance_clear: false, people: [] };
  }
  return { result: r, applied };
}

/** Guest first, then each plus-one; missing people default to NONE; NONE never mixed with real codes. */
export function shapePeople(
  people: { who: string; diet: string[] }[],
  plusOnes: number,
): { who: string; diet: string[] }[] {
  const out: { who: string; diet: string[] }[] = [];
  for (let i = 0; i <= plusOnes; i++) {
    const p = people[i];
    let diet = p && p.diet.length ? p.diet : ["NONE"];
    if (diet.length > 1) diet = diet.filter((d) => d !== "NONE");
    out.push({ who: i === 0 ? "guest" : `plus_one_${i}`, diet: [...new Set(diet)] });
  }
  return out;
}

const TRIVIAL_YES =
  /^(yes|y|yes please|yes!|yes\.|yep|yeah|sure|count me in|i'?ll be there|yes,? i'?ll be there\.?)$/i;
const TRIVIAL_NO =
  /^(no|n|no thanks|no thank you|no,? thanks|can'?t make it|cannot make it|sorry,? can'?t make it\.?)$/i;

/** X-50 fallback: only exact short answers are classified without the LLM. */
export function fallbackClassify(text: string): Classification | null {
  const t = text
    .trim()
    .replace(/[.!]+$/, "")
    .trim();
  if (
    isOptOut(t) &&
    /^(stop|unsubscribe|remove me|stop emailing me|please stop emailing me)$/i.test(t)
  ) {
    return { ...unclear(t), opt_out: true };
  }
  if (TRIVIAL_YES.test(t)) return attending(0, t);
  if (TRIVIAL_NO.test(t)) return declined(t);
  return null;
}
