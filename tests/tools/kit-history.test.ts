/**
 * TOOL, not a spec test (skipped unless KIT_HISTORY=1): replays a course test kit into the PRODUCTION
 * database so it appears in History. Simulation event (fake transport, fake clock) -> no real email;
 * production workers never touch simulation events (scheduler safety lock). Replies are read by the
 * REAL Gemini classifier with production settings (F-01 thank-you on).
 *   KIT_HISTORY=1 KIT_FILE=Test_A_Full_Event.xlsx pnpm exec vitest run tests/tools/kit-history.test.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe.runIf(process.env.KIT_HISTORY === "1")("kit -> production History", () => {
  it("replays the kit and records it", async () => {
    const env: Record<string, string> = {};
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (m) env[m[1]] = m[2];
    }
    process.env.DATABASE_URL = env.PROD_DATABASE_URL;
    process.env.TOKEN_HMAC_SECRET = env.TOKEN_HMAC_SECRET;
    const { getDb } = await import("@/lib/store/db");
    const { Scenario, minutesOf } = await import("../helpers/harness");
    const { DEFAULT_FLAGS } = await import("@/lib/config");
    const { RuleWrappedClassifier } = await import("@/lib/interpret/classifier");
    const { GeminiModel } = await import("@/lib/interpret/gemini");
    const { handleUpload } = await import("@/lib/engine/upload");
    const { checkAll } = await import("@/lib/evals/hard");
    const { rebuildReport } = await import("@/lib/engine/close");
    const kitMod = await import("../helpers/kit");
    const db = await getDb();
    const file = process.env.KIT_FILE ?? "Test_A_Full_Event.xlsx";

    // 1) the file exactly as supplied (host placeholder) -> REJECTED entry, no email at all
    const s0 = await Scenario.create({}, { db, close: async () => {} });
    const rej = await handleUpload(s0.ctx, {
      bytes: readFileSync(file),
      filename: "Test_A_Full_Event.xlsx (as supplied)",
    });
    expect(rej.ok).toBe(false);
    expect(s0.transport.sent).toEqual([]);

    // 2) host filled in -> full simulated event, replies read by real Gemini
    const s = await Scenario.create(
      { flags: { ...DEFAULT_FLAGS, F01_ACK: true } },
      { db, close: async () => {} },
    );
    s.ctx = {
      ...s.ctx,
      classifier: new RuleWrappedClassifier(new GeminiModel(env.GEMINI_API_KEY), s.config),
    };
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(readFileSync(file) as unknown as ArrayBuffer);
    const ws = wb.worksheets.find((w) => w.name.trim().toLowerCase() === "event details")!;
    const col = (ws.getRow(1).values as unknown[]).findIndex(
      (v) => String(v).trim() === "host_email",
    );
    ws.getRow(2).getCell(col).value = kitMod.HOST;
    const up = await s.uploadBytes(
      Buffer.from(await wb.xlsx.writeBuffer()),
      "Test_A_Full_Event.xlsx",
    );
    expect(up.ok).toBe(true);
    const kit = await kitMod.readKit(file);
    const script = kit.script.map((r) => ({ ...r, gold: null })); // real Gemini reads every reply
    await kitMod.replayScript(s, script);
    await s.runUntil(61);

    const out = await s.outbound();
    const lines: string[] = [`run ${s.runId}`, "", "EMAILS (minute, recipient, type, subject):"];
    for (const o of out) lines.push(`${minutesOf(o)}\t${o.guestId}\t${o.type}\t${o.subject}`);
    lines.push("", "REPORT:", (await s.report()) ?? "(none)", "NOTICES:");
    for (const n of await s.noticesRows()) lines.push(`- ${n.topic}: ${n.body.split("\n")[0]}`);
    const v = await checkAll(db, s.runId);
    lines.push("", `Family A violations: ${v.length}`, ...v.map((x) => `${x.id} ${x.detail}`));
    lines.push(`rebuild == sent: ${(await rebuildReport(db, s.runId)) === (await s.report())}`);
    writeFileSync(process.env.KIT_OUT ?? "kit-history-run.txt", lines.join("\n") + "\n");
    expect(v).toEqual([]);
  }, 600_000);
});
