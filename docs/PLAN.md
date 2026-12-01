# Build plan

| Phase | Scope                                                                                                                          | Exit criterion                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| P0    | Read docs; CLAUDE.md; PLAN; TRACEABILITY skeleton                                                                              | docs committed                     |
| P1    | Scaffold (Next.js 16, TS strict, pnpm), CI, Drizzle schema + migrations, PGlite tests, Clock, config                           | typecheck + first tests green      |
| P2    | Roster parser + validator, fixtures, uploads table                                                                             | all TC-V green                     |
| P3    | Mail guard, transports (simulation, Gmail, fake), templates, inbound cleaning/matching                                         | TC-I, TC-S green                   |
| P4    | Classifier (Gemini + rules), mocked                                                                                            | TC-P, TC-C, TC-D green             |
| P5    | Engine: state machine, scheduler, reminders, clarifications, close, allocator, reports, escalations, notices; Family A checker | TC-R, TC-A, TC-E, TC-F, TC-T green |
| P6    | Golden TC-X01, TC-X02..06, idempotency triple-run, property tests                                                              | green                              |
| P7    | UI (landing, upload, dashboard, report, simulation console, previews, History + replay), safeguards, Playwright                | e2e green                          |
| P8    | Real-Gemini eval suite (>=250 replies), prompt tuning; simulator (E-C)                                                         | targets met                        |
| P9    | Neon + Vercel deploy, cron, smoke test, Lighthouse, README, traceability                                                       | prod smoke passes, CI green        |

Architecture: see `docs/ARCHITECTURE.md`. Deviations: `docs/DEVIATIONS.md`.
