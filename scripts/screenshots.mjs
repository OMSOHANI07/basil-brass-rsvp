// Captures README screenshots from a deployed URL: node scripts/screenshots.mjs <base> <runId>
import { chromium } from "@playwright/test";
const [base, run] = process.argv.slice(2);
const browser = await chromium.launch();
const shots = [
  ["landing", "/"],
  ["upload", "/upload"],
  ["dashboard", `/events/${run}`],
  ["report", `/events/${run}/report`],
  ["history", "/history"],
  ["previews", "/previews"],
];
for (const theme of ["light", "dark"]) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: theme,
  });
  const page = await ctx.newPage();
  for (const [name, path] of shots) {
    if (theme === "dark" && !["landing", "dashboard"].includes(name)) continue;
    await page.goto(base + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    await page.screenshot({
      path: `docs/screenshots/${name}${theme === "dark" ? "-dark" : ""}.png`,
    });
  }
  await ctx.close();
}
await browser.close();
console.log("screenshots written");
