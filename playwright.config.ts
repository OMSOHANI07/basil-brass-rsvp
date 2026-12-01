import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3100", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "rm -rf .pglite-e2e && pnpm build && pnpm start -p 3100",
    url: "http://localhost:3100",
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      PGLITE_DIR: ".pglite-e2e",
      MAIL_MODE: "simulation",
      DATABASE_URL: "",
      GEMINI_API_KEY: "",
      CRON_SECRET: "e2e-secret",
      TOKEN_HMAC_SECRET: "e2e",
    },
  },
});
