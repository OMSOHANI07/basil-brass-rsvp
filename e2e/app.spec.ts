import { expect, test } from "@playwright/test";
import path from "node:path";

const fx = (f: string) => path.join(process.cwd(), "fixtures", f);

test.describe.serial("Basil & Brass UI", () => {
  let runId = "";

  test("landing: hero, nav and keyboard access", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Every seat/ })).toBeVisible();
    for (const l of ["Home", "Upload", "Dashboard", "History", "Simulation"])
      await expect(
        page.getByRole("navigation").getByRole("link", { name: l, exact: true }),
      ).toBeVisible();
    await expect(page.getByText(/log ?in|sign ?in/i)).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.getByRole("button", { name: /dark mode|light mode/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", /dark|light/);
  });

  test("upload: invalid roster shows every error with sheet/row/column and records it", async ({
    page,
  }) => {
    await page.goto("/upload");
    await page.locator("#roster").setInputFiles(fx("multi_error.xlsx"));
    await expect(
      page.getByRole("heading", { name: "The guest list needs a few fixes" }),
    ).toBeVisible();
    await expect(page.getByText("Row 3 · email")).toBeVisible();
    await expect(page.getByText("Row 5 · vip")).toBeVisible();
    await expect(page.getByText("Row 2 · venue_capacity")).toBeVisible();
    await expect(page.getByText("Nothing was sent to any guest.")).toBeVisible();
  });

  test("upload: golden roster preview, timeline, Begin RSVPs -> live dashboard", async ({
    page,
  }) => {
    await page.goto("/upload");
    await page.locator("#roster").setInputFiles(fx("golden_ev01.xlsx"));
    await expect(page.getByText("Every cell checks out")).toBeVisible();
    await expect(page.getByText("RSVPs close")).toBeVisible();
    await expect(page.getByRole("cell", { name: /Asha/ })).toBeVisible();
    await page.getByRole("button", { name: /Begin RSVPs/ }).click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}/);
    runId = page.url().split("/events/")[1].split("?")[0];
    await expect(page.getByRole("heading", { name: "Client Dinner" })).toBeVisible();
    await expect(page.getByRole("timer")).toBeVisible();
    await expect(page.getByText(/You're invited: Client Dinner/).first()).toBeVisible();
  });

  test("simulation console: reply as a guest, watch the state change, fast-forward to close", async ({
    page,
  }) => {
    await page.goto(`/simulation?run=${runId}`);
    await page.getByRole("button", { name: /G001\s+Asha/ }).click();
    await page.getByPlaceholder(/Type the guest's reply/).fill("yes");
    await page.getByRole("button", { name: /Deliver reply/ }).click();
    await expect(page.getByText("ATTENDING_INTENT")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /G002\s+Rahul/ }).click();
    await page.getByPlaceholder(/Type the guest's reply/).fill("no");
    await page.getByRole("button", { name: /Deliver reply/ }).click();
    await expect(page.getByText("DECLINED", { exact: true })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /To close/ }).click();
    await expect(page.getByText("RSVPs are closed.")).toBeVisible({ timeout: 60_000 });
    await page.goto(`/events/${runId}/report`);
    await expect(page.getByLabel("Final report text")).toContainText("G001 | ATTENDING | 1");
    await expect(page.getByLabel("Final report text")).toContainText("G002 | DECLINED | 0");
    await expect(page.getByLabel("Final report text")).toContainText("G004 | NO_REPLY | 0");
    await expect(page.getByLabel("Final report text")).toContainText("Total headcount: 1");
  });

  test("H-01 H-05 History lists events; search, filters and sort work; card opens detail; H-06 replay plays", async ({
    page,
  }) => {
    await page.goto("/history");
    await expect(page.getByRole("region", { name: "History summary" })).toBeVisible();
    const cards = page.locator("ul li button[aria-label]");
    await expect(cards).toHaveCount(2);
    await page.getByPlaceholder("Search by event name or ID").fill("client");
    await expect(cards).toHaveCount(1);
    await page.getByPlaceholder("Search by event name or ID").fill("");
    await page.getByLabel("Status").selectOption("REJECTED");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("0 guest emails sent");
    await expect(cards.first()).toContainText("problems found");
    await cards.first().click();
    await expect(page.getByText(/guest emails sent · host notified once/)).toBeVisible();
    await page.getByRole("button", { name: "Close detail" }).click();
    await page.getByLabel("Status").selectOption("CLOSED");
    await page.getByLabel("Sort").selectOption("oldest");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Client Dinner");
    await cards.first().click();
    await expect(page.getByRole("tab", { name: "Timeline replay" })).toBeVisible();
    const clock = page.locator("span.tnum.text-sm.text-ink-soft").first();
    const before = await clock.textContent();
    await page.getByRole("button", { name: "60x" }).click();
    await page.getByRole("button", { name: "Play replay" }).click();
    await page.waitForTimeout(2500);
    await expect(clock).not.toHaveText(before ?? "");
    await page.getByRole("tab", { name: "report" }).click();
    await expect(page.getByLabel("Final report text")).toContainText("Total headcount: 1");
  });

  test("previews and robots", async ({ page, request }) => {
    await page.goto("/previews");
    await expect(page.getByText("[EV-01] Final headcount")).toBeVisible();
    const robots = await request.get("/robots.txt");
    expect(await robots.text()).toContain("Disallow: /");
    const res = await request.get("/");
    expect(res.headers()["x-robots-tag"]).toContain("noindex");
    const tick = await request.post("/api/cron/tick");
    expect(tick.status()).toBe(401);
  });
});
