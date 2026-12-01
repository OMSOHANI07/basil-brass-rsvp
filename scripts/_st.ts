import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split("\n")) { const m = /^([A-Z_]+)=(.*)$/.exec(l.trim()); if (m) process.env[m[1]] ??= m[2]; }
(async () => {
  const { Pool, neonConfig } = await import("@neondatabase/serverless");
  neonConfig.webSocketConstructor = (await import("ws")).default;
  const p = new Pool({ connectionString: process.env.PROD_DATABASE_URL });
  const e = await p.query("select run_id, event_id, status, mail_mode, t0, close_at, paused_reason, operator_alert from events where event_id='EV-02'");
  console.log(e.rows);
  if (e.rows[0]) {
    const o = await p.query("select guest_id, type, status, attempts, error, sent_at from outbound where run_id=$1 order by id", [e.rows[0].run_id]);
    for (const r of o.rows) console.log(r.guest_id, r.type, r.status, r.attempts, r.error ?? "", r.sent_at?.toISOString().slice(11, 19) ?? "");
  }
  await p.end();
})();
