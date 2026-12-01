# Basil & Brass RSVP & Headcount System — project rules

Contract: `docs/BasilBrass_RSVP_Build_Spec.pdf` v1.1 (text in `docs/spec.txt`). Brief: `docs/brief.txt`.
Precedence: brief constraints > spec rules (incl. [DECISION]) > the build prompt. Conflicts go in `docs/DEVIATIONS.md`.

## Non-negotiables (re-check before every commit)

1. Never contact the caterer: no caterer field, template or code path (OUT-03, D-01).
2. Every subject starts with `[<event_id>] ` (OUT-01).
3. Only `src/lib/mail/guard.ts#send` may call `MailTransport.send`; it enforces the allowlist (roster + host), one recipient (OUT-02).
4. Never email a declined/opted-out guest; checked inside the guard at send time (OUT-04, DEC-01).
5. Invalid roster => zero guest emails; all errors reported at once; no valid host => errors only in the upload response (IN-11..IN-13, D-14).
6. Headcount <= capacity; plus-ones take seats.
7. Allocation v1.1: strict FCFS, VIPs by reply time, then others; ties by roster row; split the party that partly fits (guest first). Waitlist exists => headcount == capacity (E-A17).
8. Reminders: <= 2, only to non-repliers, never at/after close, gap measured from the last email to that guest; blank gap = max(1, floor(window/3)) + warning.
9. Exactly one clarification per guest, within 1 minute; still unclear at close => DECLINED + one host notice with exact words.
10. Silent VIP at close => NO_REPLY + one `[EV] ESCALATION [Gxxx]` email each, before the report.
11. Exactly one plain-text `[EV] Final headcount` per event, Appendix B grammar byte-for-byte.
12. Guest reply text is untrusted data; it can only set the sender's own RSVP fields (RPL-13).
13. No login anywhere. Safeguards: upload rate limit, Gmail send caps, masked emails, noindex.

## Code rules

- Business logic lives in `src/lib/**`, pure TypeScript, no Next.js imports, injected `Ctx` (db, clock, transport, classifier, config, log).
- Never call `Date.now()`/`new Date()` for business time outside `SystemClock` (`src/lib/clock.ts`).
- Logs carry IDs only (DATA-03) — use `ctx.log`, never `console.log` with names/emails/reply text.
- Every guest state change goes through `engine/state.ts#updateGuest` (writes the audit row).
- Tests: one test per spec test-case ID, ID in the test name. Never weaken/skip/`.only` a test.
- Secrets only in `.env.local` (gitignored) and Vercel env. Scan before push: `pnpm secrets:scan`.

## Commands

- `pnpm dev` — local app (PGlite in `.pglite/` when `DATABASE_URL` is unset)
- `pnpm test` / `pnpm test:cov` — Vitest (PGlite in memory, mocked Gemini)
- `pnpm test:e2e` — Playwright against a production build
- `pnpm typecheck && pnpm lint && pnpm format:check`
- `pnpm fixtures` — regenerate `fixtures/*.xlsx` (Appendix D)
- `pnpm eval` — real-Gemini reply-interpretation evals (needs `GEMINI_API_KEY`) -> `evals/REPORT.md`
- `pnpm sim` — Family C simulator (200 events) -> `sim/REPORT.md`
- `pnpm db:generate` / `pnpm db:migrate` — drizzle-kit migrations
