import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: "forks",
    coverage: {
      provider: "v8",
      include: ["src/lib/**"],
      exclude: [
        "src/lib/mail/gmail.ts",
        "src/lib/interpret/gemini.ts",
        "src/lib/store/db.ts",
        "src/lib/runtime.ts",
      ],
      reporter: ["text-summary", "json-summary", "json", "html"],
      thresholds: {
        lines: 90,
        "src/lib/mail/guard.ts": { lines: 100 },
        "src/lib/engine/allocator.ts": { lines: 100 },
        "src/lib/report/final.ts": { lines: 100 },
      },
    },
  },
});
