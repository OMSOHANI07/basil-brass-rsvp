import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
import("../src/lib/interpret/gemini").then(async ({ GeminiModel }) => {
  const m = new GeminiModel(process.env.GEMINI_API_KEY!);
  const t = Date.now();
  const r = await m.generate("Haan aaunga, wife ke saath. Dono veg.", null, null);
  console.log(m.name, Date.now() - t, "ms", r.tokens, r.text);
});
