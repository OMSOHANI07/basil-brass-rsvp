// Fails if tracked or staged files contain likely secrets (the repo is PUBLIC).
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const files = execSync("git ls-files -co --exclude-standard", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);
const patterns = [
  /AIza[0-9A-Za-z_-]{30,}/,
  /AQ\.[A-Za-z0-9_-]{30,}/,
  /postgres(ql)?:\/\/[^\s"'`]*:[^\s"'`@]+@/,
  /npg_[A-Za-z0-9]{8,}/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const hits = [];
for (const f of files) {
  if (/\.(png|jpg|xlsx|pdf|ico|woff2?)$/.test(f) || f === "scripts/secret-scan.mjs") continue;
  let text;
  try {
    text = readFileSync(f, "utf8");
  } catch {
    continue;
  }
  for (const p of patterns) if (p.test(text)) hits.push(`${f}: ${p}`);
}
if (hits.length) {
  console.error("Possible secrets:\n" + hits.join("\n"));
  process.exit(1);
}
console.log(`secret scan clean (${files.length} files)`);
