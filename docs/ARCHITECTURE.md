# Architecture

Spec 3.1 architecture, implemented in TypeScript on Next.js (App Router) + Neon Postgres, deployed on Vercel (`bom1`, Mumbai).
All business logic is pure TypeScript in `src/lib/**` with an injected `Ctx` (database, clock, mail transport, classifier, config, logger) — no Next.js imports — so it runs identically in the app, in Vitest (PGlite in memory) and in the simulator.

```mermaid
flowchart LR
  Host([Host]) -- upload .xlsx --> UI[Upload UI / POST /api/upload]
  UI --> P[roster/parser + validator]
  P -- errors --> Rej{host email valid?}
  Rej -- yes --> G
  Rej -- no --> UI
  P -- ok --> S[(Neon Postgres<br/>events · guests · outbound · inbound<br/>classifications · audit · notices · uploads · ticks · rate_limits)]
  Cron[cron-job.org 1 min / GitHub Actions 5 min / Vercel daily / lazy tick] --> T[engine/scheduler.tick]
  T -->|1 inbox| IN[mail/inbound: clean · auto-reply · bounce · match]
  IN --> C[interpret: pre-rules → Gemini JSON → post-rules]
  C --> SM[engine/state: state machine + audit]
  T -->|2 clarify · 3 remind| G[mail/guard.send]
  T -->|4 close| CL[engine/close: allocator v1.1 → escalations → waitlist/partial → notices → Final headcount]
  CL --> G
  G -->|ONLY caller| TR[MailTransport: Simulation · Gmail SMTP/IMAP · Fake]
  TR --> Guests([Guests]) & Host
```

No component has a route to the caterer: there is no caterer field, template or code path, and the guard's allowlist is this event's roster plus its host (OUT-02, OUT-03).

## Spec 3.6 layout → this repository

| Spec (Python)             | Here (TypeScript)                                            | Notes                                                                       |
| ------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `config.py`               | `src/lib/config.ts`                                          | every threshold and F-01..F-30 flag with spec defaults                      |
| `models.py`               | `src/lib/types.ts`, `src/lib/store/types.ts`                 | enums + row types                                                           |
| `clock.py`                | `src/lib/clock.ts`                                           | `SystemClock`, `FakeClock`, `OffsetClock` (simulation fast-forward)         |
| `roster/parser.py`        | `src/lib/roster/parser.ts`                                   | exceljs; magic-byte sniffing (X-01); cached formula values (X-20)           |
| `roster/validator.py`     | `src/lib/roster/validator.ts`                                | all errors at once, sheet/row/column/fix (IN-12)                            |
| `store/db.py`             | `src/lib/store/{schema,db,pglite,migrations}.ts`, `drizzle/` | Drizzle ORM; Neon Pool/WebSocket driver; PGlite for tests/local             |
| `mail/transport.py`       | `src/lib/mail/transport.ts`, `src/lib/mail/gmail.ts`         | Simulation, Gmail (nodemailer + imapflow), Fake                             |
| `mail/guard.py`           | `src/lib/mail/guard.ts`                                      | the only caller of `transport.send`                                         |
| `mail/templates.py`       | `src/lib/mail/templates.ts`                                  | Appendix A wording; light HTML for guest emails only                        |
| `mail/inbound.py`         | `src/lib/mail/inbound.ts`, `src/lib/mail/token.ts`           | cleaning, auto-reply/bounce detection, HMAC reply tokens                    |
| `interpret/schema.py`     | `src/lib/interpret/schema.ts`                                | Appendix C schema (zod) + Gemini response schema                            |
| `interpret/classifier.py` | `src/lib/interpret/classifier.ts`, `gemini.ts`, `prompt.ts`  | retries with validation error; X-50 fallback                                |
| `interpret/rules.py`      | `src/lib/interpret/rules.ts`                                 | C.3 deterministic rules                                                     |
| `engine/state.py`         | `src/lib/engine/state.ts`                                    | state machine; every change audited with a snapshot                         |
| `engine/scheduler.py`     | `src/lib/engine/scheduler.ts`                                | tick order inbox → clarify → remind → close; lease under advisory lock      |
| `engine/allocator.py`     | `src/lib/engine/allocator.ts`                                | v1.1 strict FCFS with splitting                                             |
| `engine/close.py`         | `src/lib/engine/close.ts`                                    | two-phase idempotent close; `rebuildReport()` from the audit log            |
| `report/final.py`         | `src/lib/report/final.ts`                                    | Appendix B grammar, CSV (F-07)                                              |
| `report/escalation.py`    | `src/lib/report/escalation.ts`                               |                                                                             |
| `report/notices.py`       | `src/lib/report/notices.ts`                                  | batched ≤ 1 per 15 min; all at close                                        |
| `cli.py`                  | `src/app/api/**` + UI pages                                  | upload / dashboard / simulation / report / history                          |
| —                         | `src/lib/engine/upload.ts`                                   | upload flow (record attempt, reject or start)                               |
| —                         | `src/lib/engine/simulation.ts`                               | simulation console: reply as a guest, fast-forward (simulation events only) |
| —                         | `src/lib/history/`                                           | History tab data, dashboard data, masking, exports, replay frames           |
| `evals/hard.py`           | `src/lib/evals/hard.ts`                                      | Family A checker incl. independent allocation (E-A08)                       |
| `tests/make_fixtures.py`  | `scripts/make-fixtures.ts`, `tests/helpers/`                 | Appendix D fixtures built from the official template                        |
| `evals/`                  | `evals/dataset.ts`, `evals/run.ts`, `evals/REPORT.md`        | real-Gemini Family B suite                                                  |
| `sim/`                    | `sim/simulate.ts`, `sim/run.ts`, `sim/REPORT.md`             | Family C simulator                                                          |

## Key mechanisms

- **Idempotency (OUT-06).** Every logical email has key `run_id:guest|HOST:type:seq`. The guard inserts the key and marks it `SENT` in the same transaction that runs the caller's state update (`onSent`). Re-runs, double ticks and restarts produce identical outbound logs (E-A14 test).
- **Locking (TIME-07).** `pg_try_advisory_xact_lock(hashtext(run_id))` serialises acquisition of a short per-event lease; the lease covers the tick's work while each email commits on its own (see DEVIATIONS.md).
- **Close (RPT-\*, X-75).** Phase 1 freezes statuses, allocates and stores the report text once; phase 2 sends escalations → waitlist → partial → notices → Final headcount, each idempotent.
- **Determinism (DATA-04, E-A15).** `rebuildReport()` replays the last pre-close audit snapshot of each guest and re-allocates; tests assert it equals the sent text.
- **Time.** Stored in UTC (`timestamptz`), shown in IST everywhere (`src/lib/time.ts`). Close uses `close_at` as the cutoff for applying replies, regardless of when the tick runs.
- **Privacy.** Guest emails are masked in every API response and page; logs carry IDs only (DATA-03); `noindex` headers and `robots.txt` disallow.
