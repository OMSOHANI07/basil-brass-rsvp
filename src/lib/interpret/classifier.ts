/**
 * Reply classifier pipeline (RPL-01, Appendix C): pre-rules -> model (temperature 0, JSON schema,
 * zod-validated, retried with the validation error appended) -> post-rules. If the model stays
 * unavailable, only trivial answers are classified by rules; everything else is requeued (X-50) and
 * never consumes the guest's clarification (TC-C10).
 */
import type { Config } from "../config";
import { ClassificationSchema, type Classification } from "./schema";
import { fallbackClassify, postRules, preRules } from "./rules";

export type ModelResponse = { text: string; tokens: number };

export interface ModelClient {
  readonly name: string;
  readonly promptVersion: string;
  /** Returns raw JSON text. `previousError` is appended to the prompt on retries. */
  generate(
    replyText: string,
    clarificationQuestion: string | null,
    previousError: string | null,
  ): Promise<ModelResponse>;
}

export type ClassifyInput = {
  text: string;
  calendar?: string | null;
  clarificationQuestion?: string | null;
};

export type ClassifyResult = {
  classification: Classification;
  model: string;
  promptVersion: string;
  latencyMs: number;
  tokens: number;
  applied: string[];
  raw: unknown;
  source: "rules" | "model" | "fallback";
  /** True when no model answer failed JSON/schema validation (network errors are not schema failures). */
  firstTryValid: boolean;
  schemaFailures: number;
};

export class LlmUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

export interface Classifier {
  classify(input: ClassifyInput): Promise<ClassifyResult>;
}

export class RuleWrappedClassifier implements Classifier {
  constructor(
    private readonly model: ModelClient,
    private readonly cfg: Pick<Config, "CONFIDENCE_THRESHOLD" | "LLM_MAX_RETRIES">,
    private readonly now: () => number = () => performance.now(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  async classify(input: ClassifyInput): Promise<ClassifyResult> {
    const start = this.now();
    const pre = preRules(input.text, input.calendar);
    if (pre.result) {
      return {
        classification: pre.result,
        model: "rules",
        promptVersion: this.model.promptVersion,
        latencyMs: Math.round(this.now() - start),
        tokens: 0,
        applied: pre.applied,
        raw: null,
        source: "rules",
        firstTryValid: true,
        schemaFailures: 0,
      };
    }
    let prevError: string | null = null;
    let tokens = 0;
    let schemaFailures = 0;
    let lastRaw: unknown = null;
    for (let attempt = 0; attempt <= this.cfg.LLM_MAX_RETRIES; attempt++) {
      let resp: ModelResponse;
      try {
        resp = await this.model.generate(
          input.text,
          input.clarificationQuestion ?? null,
          prevError,
        );
      } catch (e) {
        prevError = null;
        if (attempt < this.cfg.LLM_MAX_RETRIES) await this.sleep(250 * 2 ** attempt);
        lastRaw = { error: e instanceof Error ? e.message.slice(0, 200) : "error" };
        continue;
      }
      tokens += resp.tokens;
      lastRaw = resp.text;
      let parsed: unknown;
      try {
        parsed = JSON.parse(resp.text);
      } catch {
        prevError = "Output was not valid JSON. Return only the JSON object.";
        schemaFailures++;
        continue;
      }
      const v = ClassificationSchema.safeParse(parsed);
      if (!v.success) {
        schemaFailures++;
        prevError = `Output failed schema validation: ${v.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")
          .slice(0, 400)}`;
        continue;
      }
      const post = postRules(input.text, v.data, this.cfg.CONFIDENCE_THRESHOLD, input.calendar);
      return {
        classification: post.result,
        model: this.model.name,
        promptVersion: this.model.promptVersion,
        latencyMs: Math.round(this.now() - start),
        tokens,
        applied: post.applied,
        raw: parsed,
        source: "model",
        firstTryValid: schemaFailures === 0,
        schemaFailures,
      };
    }
    const fb = fallbackClassify(input.text);
    if (fb) {
      const post = postRules(input.text, fb, this.cfg.CONFIDENCE_THRESHOLD, input.calendar);
      return {
        classification: post.result,
        model: "rules-fallback",
        promptVersion: this.model.promptVersion,
        latencyMs: Math.round(this.now() - start),
        tokens,
        applied: ["fallback", ...post.applied],
        raw: lastRaw,
        source: "fallback",
        firstTryValid: schemaFailures === 0,
        schemaFailures,
      };
    }
    throw new LlmUnavailableError("classifier unavailable after retries");
  }
}

/** Test/simulation model: answers from a lookup (gold labels) or a function; can be switched off. */
export class MockModel implements ModelClient {
  readonly name = "mock";
  readonly promptVersion = "mock-1";
  down = 0;
  calls = 0;
  constructor(private readonly answer: (text: string) => Classification | string | null) {}
  async generate(text: string): Promise<ModelResponse> {
    this.calls++;
    if (this.down > 0) {
      this.down--;
      throw new Error("model unavailable");
    }
    const a = this.answer(text);
    if (a === null) throw new Error("no mock answer for reply");
    return { text: typeof a === "string" ? a : JSON.stringify(a), tokens: 100 };
  }
}
