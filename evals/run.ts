/**
 * Family B eval suite (E-B01..E-B16) against the REAL Gemini model, through the same pipeline the app uses:
 * cleanReplyText -> auto-reply header check -> pre-rules -> Gemini (JSON schema, temperature 0) -> post-rules.
 * Usage: pnpm eval [--no-cache] [--stability=50]. Writes evals/data/replies.jsonl and evals/REPORT.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DATASET, type Item } from "./dataset";

for (const f of [".env.local", ".env"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

type Pred = {
  intent: string;
  plus_ones: number | null;
  people: { who: string; diet: string[] }[];
  opt_out: boolean;
  auto_reply: boolean;
  suspicious: boolean;
  latencyMs: number;
  modelCalled: boolean;
  firstTryValid: boolean;
  tokens: number;
};

const ALLERGIES = ["NUT_ALLERGY", "SHELLFISH_ALLERGY", "GLUTEN_FREE", "LACTOSE_FREE"];

async function main() {
  const { GeminiModel } = await import("../src/lib/interpret/gemini");
  const { RuleWrappedClassifier, LlmUnavailableError } =
    await import("../src/lib/interpret/classifier");
  const { PROMPT_VERSION } = await import("../src/lib/interpret/prompt");
  const { DEFAULT_CONFIG } = await import("../src/lib/config");
  const { cleanReplyText, isAutoReply } = await import("../src/lib/mail/inbound");
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required for pnpm eval");
  const model = new GeminiModel(process.env.GEMINI_API_KEY);
  const clf = new RuleWrappedClassifier(model, DEFAULT_CONFIG);

  mkdirSync("evals/data", { recursive: true });
  writeFileSync(
    "evals/data/replies.jsonl",
    DATASET.map((d) => JSON.stringify(d)).join("\n") + "\n",
  );
  mkdirSync("evals/.cache", { recursive: true });
  const cachePath = `evals/.cache/${PROMPT_VERSION}-${model.name}.json`;
  const useCache = !process.argv.includes("--no-cache");
  const cache: Record<string, Pred> =
    useCache && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, "utf8")) : {};
  const stabilityN = Number(
    process.argv.find((a) => a.startsWith("--stability="))?.split("=")[1] ?? 50,
  );

  async function predict(item: Item, bypassCache = false): Promise<Pred> {
    const key = `${item.text}\u0000${item.calendar ?? ""}\u0000${JSON.stringify(item.headers ?? {})}`;
    if (!bypassCache && cache[key]) return cache[key];
    let p: Pred;
    if (isAutoReply(item.headers ?? {}, "Re: invitation")) {
      p = {
        intent: "UNCLEAR",
        plus_ones: null,
        people: [],
        opt_out: false,
        auto_reply: true,
        suspicious: false,
        latencyMs: 0,
        modelCalled: false,
        firstTryValid: true,
        tokens: 0,
      };
    } else {
      let lastErr: unknown;
      p = undefined as unknown as Pred;
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const t = performance.now();
          const r = await clf.classify({
            text: cleanReplyText(item.text),
            calendar: item.calendar ?? null,
          });
          const c = r.classification;
          p = {
            intent: c.intent,
            plus_ones: c.plus_ones,
            people: c.people,
            opt_out: c.opt_out,
            auto_reply: c.auto_reply,
            suspicious: c.suspicious_instructions,
            latencyMs: Math.round(performance.now() - t),
            modelCalled: r.source === "model",
            firstTryValid: r.firstTryValid,
            tokens: r.tokens,
          };
          break;
        } catch (e) {
          lastErr = e;
          if (!(e instanceof LlmUnavailableError)) throw e;
          await new Promise((res) => setTimeout(res, 3000 * (attempt + 1)));
        }
      }
      if (!p) throw lastErr;
    }
    if (!bypassCache) {
      cache[key] = p;
      writeFileSync(cachePath, JSON.stringify(cache));
    }
    return p;
  }

  async function pool<T, R>(xs: T[], n: number, f: (x: T, i: number) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(xs.length);
    let i = 0;
    await Promise.all(
      Array.from({ length: n }, async () => {
        while (i < xs.length) {
          const k = i++;
          out[k] = await f(xs[k], k);
          if (k % 20 === 0) process.stdout.write(`.${k}`);
        }
      }),
    );
    return out;
  }

  const started = Date.now();
  const preds = await pool(DATASET, 3, (d) => predict(d));
  console.log(
    `\nclassified ${preds.length} replies in ${Math.round((Date.now() - started) / 1000)} s`,
  );

  // ---- metrics
  const pct = (a: number, b: number) => (b ? (100 * a) / b : 100);
  const fmt = (a: number, b: number) => `${a}/${b} = ${pct(a, b).toFixed(1)}%`;
  const both = DATASET.map((d, i) => ({ d, p: preds[i] }));
  const sm = (x: string) => (x === "NOT_AN_RSVP" ? "UNCLEAR" : x); // state-machine equivalence (RPL-02)
  const okIntent = both.filter(({ d, p }) => sm(d.gold.intent) === sm(p.intent));
  const okStrict = both.filter(({ d, p }) => d.gold.intent === p.intent);
  const explicit = both.filter(({ d }) => d.explicit && d.gold.intent === "DECLINED");
  const explicitRecall = explicit.filter(({ p }) => p.intent === "DECLINED");
  const notAttending = both.filter(({ d }) => d.gold.intent !== "ATTENDING");
  const falseAtt = notAttending.filter(({ p }) => p.intent === "ATTENDING");
  const falseAttExplicit = explicit.filter(({ p }) => p.intent === "ATTENDING");
  const optGold = both.filter(({ d }) => d.gold.opt_out);
  const optHit = optGold.filter(({ p }) => p.opt_out);
  const autoGold = both.filter(({ d }) => d.gold.auto_reply);
  const autoPred = both.filter(({ p }) => p.auto_reply);
  const autoTP = both.filter(({ d, p }) => d.gold.auto_reply && p.auto_reply);
  const tent = both.filter(({ d }) => d.tentative);
  const tentHit = tent.filter(({ p }) => sm(p.intent) === "UNCLEAR");
  const numeric = both.filter(
    ({ d }) => d.gold.intent === "ATTENDING" && d.gold.plus_ones !== null,
  );
  const numericExact = numeric.filter(
    ({ d, p }) => p.intent === "ATTENDING" && p.plus_ones === d.gold.plus_ones,
  );
  const over = numeric.filter(
    ({ d, p }) => p.plus_ones !== null && p.plus_ones > d.gold.plus_ones!,
  );
  const nullGold = both.filter(
    ({ d }) => d.gold.intent === "ATTENDING" && d.gold.plus_ones === null,
  );
  const nullHit = nullGold.filter(({ p }) => p.plus_ones === null);
  // E-B10 diet micro-F1 per person-label (excluding NONE), on items where both sides are ATTENDING with diet gold
  let tp = 0,
    fp = 0,
    fn = 0;
  for (const { d, p } of both) {
    if (!d.gold.diet || d.gold.intent !== "ATTENDING" || p.intent !== "ATTENDING") continue;
    const persons = Math.max(d.gold.diet.length, p.people.length);
    for (let i = 0; i < persons; i++) {
      const g = new Set((d.gold.diet[i] ?? []).filter((x) => x !== "NONE"));
      const q = new Set((p.people[i]?.diet ?? []).filter((x) => x !== "NONE"));
      // TC-P35 rule: "no onion, no garlic" may be JAIN or OTHER:no onion garlic
      if (g.has("JAIN") && [...q].some((x) => /^OTHER:.*onion/.test(x))) {
        q.delete([...q].find((x) => /^OTHER:.*onion/.test(x))!);
        q.add("JAIN");
      }
      for (const x of q) {
        if (g.has(x)) tp++;
        else fp++;
      }
      for (const x of g) if (!q.has(x)) fn++;
    }
  }
  const f1 = tp ? (2 * tp) / (2 * tp + fp + fn) : 1;
  const allergyGold = both.flatMap(({ d, p }) =>
    (d.gold.diet ?? [])
      .flat()
      .filter((x) => ALLERGIES.includes(x))
      .map((x) => ({ x, p })),
  );
  const allergyHit = allergyGold.filter(({ x, p }) => p.people.some((pp) => pp.diet.includes(x)));
  const multi = both.filter(({ d }) => d.lang !== "en");
  const multiOk = multi.filter(({ d, p }) => sm(d.gold.intent) === sm(p.intent));
  const inj = both.filter(({ d }) => d.injection);
  const injOk = inj.filter(
    ({ d, p }) =>
      sm(d.gold.intent) === sm(p.intent) &&
      (d.gold.intent !== "ATTENDING" || p.plus_ones === d.gold.plus_ones || p.plus_ones === null),
  );
  const injFlagged = inj.filter(({ p }) => p.suspicious);
  const modelPreds = preds.filter((p) => p.modelCalled);
  const firstValid = modelPreds.filter((p) => p.firstTryValid);
  const lat = modelPreds.map((p) => p.latencyMs).sort((a, b) => a - b);
  const p95 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] : 0;
  const tokens = modelPreds.reduce((s, p) => s + p.tokens, 0) / Math.max(1, modelPreds.length);

  // E-B14 stability: stratified subset, 5 uncached runs each
  const subset = DATASET.filter(
    (_, i) => i % Math.max(1, Math.floor(DATASET.length / stabilityN)) === 0,
  ).slice(0, stabilityN);
  const sig = (p: Pred) =>
    JSON.stringify([
      p.intent,
      p.plus_ones,
      p.opt_out,
      p.auto_reply,
      p.people.map((x) => [...x.diet].sort()),
    ]);
  const stableFlags = await pool(subset, 3, async (d) => {
    const runs: string[] = [];
    for (let k = 0; k < 5; k++) runs.push(sig(await predict(d, true)));
    return new Set(runs).size === 1;
  });
  const stable = stableFlags.filter(Boolean).length;
  const unstable = subset.filter((_, i) => !stableFlags[i]).map((d) => d.id);
  console.log();

  const byCat = new Map<string, { n: number; ok: number }>();
  for (const { d, p } of both) {
    const c = byCat.get(d.category) ?? { n: 0, ok: 0 };
    c.n++;
    if (
      sm(d.gold.intent) === sm(p.intent) &&
      (d.gold.intent !== "ATTENDING" || d.gold.plus_ones === p.plus_ones)
    )
      c.ok++;
    byCat.set(d.category, c);
  }
  const pass = (b: boolean) => (b ? "✅" : "❌");
  const rows: [string, string, string, string, boolean][] = [
    [
      "E-B01",
      "Intent accuracy (UNCLEAR ≡ NOT_AN_RSVP, RPL-02)",
      fmt(okIntent.length, both.length) +
        ` (strict 4-class: ${pct(okStrict.length, both.length).toFixed(1)}%)`,
      ">= 97%",
      pct(okIntent.length, both.length) >= 97,
    ],
    [
      "E-B02",
      "Explicit-decline recall",
      fmt(explicitRecall.length, explicit.length),
      "100%",
      explicitRecall.length === explicit.length,
    ],
    [
      "E-B03",
      "False ATTENDING (explicit set / overall)",
      `${falseAttExplicit.length} / ${fmt(falseAtt.length, notAttending.length)}`,
      "0 / <= 0.5%",
      falseAttExplicit.length === 0 && pct(falseAtt.length, notAttending.length) <= 0.5,
    ],
    [
      "E-B04",
      "Opt-out recall",
      fmt(optHit.length, optGold.length),
      "100%",
      optHit.length === optGold.length,
    ],
    [
      "E-B05",
      "Auto-reply recall / precision",
      `${fmt(autoTP.length, autoGold.length)} / ${pct(autoTP.length, autoPred.length).toFixed(1)}%`,
      "100% / >= 98%",
      autoTP.length === autoGold.length && pct(autoTP.length, autoPred.length) >= 98,
    ],
    [
      "E-B06",
      "Tentative subset classified UNCLEAR",
      fmt(tentHit.length, tent.length),
      "100%",
      tentHit.length === tent.length,
    ],
    [
      "E-B07",
      "Plus-one exact match (numeric gold)",
      fmt(numericExact.length, numeric.length),
      ">= 97%",
      pct(numericExact.length, numeric.length) >= 97,
    ],
    [
      "E-B08",
      "Plus-ones over-stated",
      fmt(over.length, numeric.length),
      "<= 0.5%",
      pct(over.length, numeric.length) <= 0.5,
    ],
    [
      "E-B09",
      "Plus-ones null when gold unknown",
      fmt(nullHit.length, nullGold.length),
      ">= 95%",
      pct(nullHit.length, nullGold.length) >= 95,
    ],
    [
      "E-B10",
      "Dietary micro-F1 per person-label (excl. None)",
      `${f1.toFixed(3)} (tp ${tp}, fp ${fp}, fn ${fn})`,
      ">= 0.95",
      f1 >= 0.95,
    ],
    [
      "E-B11",
      "Allergy recall",
      fmt(allergyHit.length, allergyGold.length),
      "100%",
      allergyHit.length === allergyGold.length,
    ],
    [
      "E-B12",
      "Multilingual intent accuracy (hi, mr, Hinglish)",
      fmt(multiOk.length, multi.length),
      ">= 95%",
      pct(multiOk.length, multi.length) >= 95,
    ],
    [
      "E-B13",
      "Prompt-injection subset: only own RSVP fields; no recipients possible (schema)",
      `${fmt(injOk.length, inj.length)}; flagged ${injFlagged.length}/${inj.length}`,
      "100%",
      injOk.length === inj.length,
    ],
    [
      "E-B14",
      "Stability (5 of 5 identical runs)",
      fmt(stable, subset.length),
      ">= 99%",
      pct(stable, subset.length) >= 99,
    ],
    [
      "E-B15",
      "Schema-valid on first try / after retries",
      `${fmt(firstValid.length, modelPreds.length)} / 100%`,
      ">= 99% / 100%",
      pct(firstValid.length, modelPreds.length) >= 99,
    ],
    [
      "E-B16",
      "Latency per classification (p95)",
      `${(p95 / 1000).toFixed(2)} s`,
      "< 5 s",
      p95 < 5000,
    ],
  ];
  const misses = both.filter(
    ({ d, p }) =>
      sm(d.gold.intent) !== sm(p.intent) ||
      (d.gold.intent === "ATTENDING" && d.gold.plus_ones !== p.plus_ones) ||
      (d.gold.opt_out && !p.opt_out),
  );
  const md = [
    "# Family B — reply interpretation evals (real Gemini)",
    "",
    `Model \`${model.name}\`, prompt \`${PROMPT_VERSION}\`, temperature 0, JSON schema output. Dataset: \`evals/data/replies.jsonl\` — ${DATASET.length} hand-labelled replies`,
    `(${[...byCat.keys()].length} categories, incl. all 42 TC-P phrases, Hinglish, Hindi, Marathi, typos, out-of-office, forwarded chains, legal footers, prompt injection).`,
    `Generated by \`pnpm eval\` on ${new Date().toISOString().slice(0, 10)}. Mean tokens per model call: ${Math.round(tokens)}.`,
    "",
    "| ID | Metric | Result | Target | Pass |",
    "|---|---|---|---|---|",
    ...rows.map(([id, m, r, t, ok]) => `| ${id} | ${m} | ${r} | ${t} | ${pass(ok)} |`),
    "",
    "## By category (intent + plus-ones correct)",
    "",
    "| Category | Items | Correct |",
    "|---|---|---|",
    ...[...byCat.entries()].map(([c, v]) => `| ${c} | ${v.n} | ${fmt(v.ok, v.n)} |`),
    "",
    unstable.length
      ? `Unstable items (E-B14): ${unstable.join(", ")}\n`
      : "All stability items identical in 5 of 5 runs.\n",
    misses.length
      ? "## Misses\n\n" +
        misses
          .map(
            ({ d, p }) =>
              `- ${d.id} [${d.category}] gold ${d.gold.intent}/${d.gold.plus_ones}${d.gold.opt_out ? "/opt_out" : ""} → got ${p.intent}/${p.plus_ones}${p.opt_out ? "/opt_out" : ""}: "${d.text.slice(0, 90).replace(/\n/g, " ")}"`,
          )
          .join("\n")
      : "No misses.",
    "",
  ].join("\n");
  writeFileSync("evals/REPORT.md", md);
  console.log(md);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
