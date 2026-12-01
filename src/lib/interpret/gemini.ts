/** Google Gemini model client (official @google/genai SDK): structured JSON output, temperature 0. */
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { ModelClient, ModelResponse } from "./classifier";
import { GEMINI_RESPONSE_SCHEMA } from "./schema";
import { PROMPT_VERSION, SYSTEM_PROMPT, userPrompt } from "./prompt";

export const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";

export class GeminiModel implements ModelClient {
  readonly promptVersion = PROMPT_VERSION;
  readonly name: string;
  private readonly ai: GoogleGenAI;
  constructor(
    apiKey: string,
    model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    private readonly timeoutMs = 8_000,
  ) {
    this.ai = new GoogleGenAI({ apiKey });
    this.name = model;
  }
  async generate(
    replyText: string,
    clarificationQuestion: string | null,
    previousError: string | null,
  ): Promise<ModelResponse> {
    const res = await this.ai.models.generateContent({
      model: this.name,
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt(replyText, clarificationQuestion, previousError) }],
        },
      ],
      config: {
        systemInstruction: SYSTEM_PROMPT,
        temperature: 0,
        seed: 7, // fixed sampling seed for run-to-run stability (E-B14)
        responseMimeType: "application/json",
        responseSchema: GEMINI_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
        maxOutputTokens: 2048,
        // LOW thinking: same accuracy on the eval set, ~2x lower and far steadier latency (E-B16).
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        abortSignal: AbortSignal.timeout(this.timeoutMs),
      },
    });
    const text = res.text ?? "";
    return { text, tokens: res.usageMetadata?.totalTokenCount ?? 0 };
  }
}
