# Basil & Brass — RSVP & Headcount System

> **Every seat, accounted for.** Upload one Excel guest list; the system runs the whole RSVP conversation by email —
> one invitation, at most two reminders, one clarification for a "maybe", waitlist and partial-seat notices — and sends
> the host **one exact `[EV] Final headcount` email** when RSVPs close. It never contacts the caterer.

**Live:** https://basil-brass-rsvp-two.vercel.app · **Spec:** [`docs/BasilBrass_RSVP_Build_Spec.pdf`](docs/BasilBrass_RSVP_Build_Spec.pdf) (v1.1) · **Brief:** [`docs/MESA_T2_Mid-term_Build_BasilBrassEvents.pdf`](docs/MESA_T2_Mid-term_Build_BasilBrassEvents.pdf)

| Light                                        | Evening service                                         |
| -------------------------------------------- | ------------------------------------------------------- |
| ![Landing](docs/screenshots/landing.png)     | ![Landing, dark](docs/screenshots/landing-dark.png)     |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Dashboard, dark](docs/screenshots/dashboard-dark.png) |
| ![Final report](docs/screenshots/report.png) | ![History](docs/screenshots/history.png)                |

## What it does

- **Upload** the [official template](docs/BasilBrass_Input_Template.xlsx) (`Guests`: guest_id, name, email, vip · `Event`: event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes). Every error is reported at once with sheet, row, column and a fix; an invalid file emails **no guest** (the host gets one rejection email, or the errors stay on screen if there is no valid host email).
- **Invites, reminders, clarifications** on schedule (all times shown in IST). Replies in English, Hindi, Marathi or Hinglish are read by **Google Gemini** (`gemini-3.6-flash`, JSON schema, temperature 0) wrapped in deterministic rules (opt-out keywords, tentative words, explicit declines, allergy safety net, prompt-injection flags).
- **Seat allocation v1.1** at close: VIPs by reply time, then everyone else by reply time; a party that only partly fits is split (guest first). If anyone is waitlisted, the room is exactly full.
- **Close:** one `[EV] ESCALATION [Gxxx]` per silent VIP, WAITLIST / PARTIAL emails, host notices, then exactly one plain-text **Final headcount** in the Appendix B format.
- **No login.** Safeguards instead: 10 uploads/IP/hour, Gmail send caps that pause (never drop), masked guest emails everywhere, `noindex`, secrets only in env.
- **Live dashboard** (countdown ring, animated seating plan with a waitlist "lounge", guest states, activity feed, dietary chart, notices, escalations), **simulation console** (reply as any guest, fast-forward a simulated evening), **email previews**, and a **History** archive of every event and rejected upload with a timeline replay.

## Architecture

```mermaid
flowchart LR
  Host([Host]) -- .xlsx --> Upload --> Validator
  Validator -- ok --> DB[(Neon Postgres)]
  Cron[cron 1 min · lazy tick] --> Tick[scheduler: inbox → clarify → remind → close]
  Tick --> Gemini[Gemini classifier + rules] --> State[state machine + audit] --> DB
  Tick --> Guard[mailGuard.send<br/>prefix · allowlist · suppression · idempotency] --> Mail[Simulation / Gmail]
  Mail --> Guests([Guests]) & Host
```

Next.js 16 (App Router, TypeScript strict) on Vercel `bom1` · Neon Postgres (`aws-ap-southeast-1`) via Drizzle + `@neondatabase/serverless` · PGlite (same schema) for tests and local dev · exceljs · `@google/genai` · nodemailer + imapflow · Tailwind 4, Framer Motion, Radix, Recharts.
Details and the spec-to-code map: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Interpretations: [`docs/DEVIATIONS.md`](docs/DEVIATIONS.md).

## Run locally

```bash
pnpm install
cp .env.example .env.local   # add GEMINI_API_KEY; leave DATABASE_URL empty to use embedded PGlite
pnpm dev                     # http://localhost:3000 (simulation mode)
```

Try it: upload `fixtures/golden_ev01.xlsx`, open **Simulation**, reply as guests, then **To close**.

## Test

```bash
pnpm typecheck && pnpm lint && pnpm format:check
pnpm test:cov      # Vitest: one test per spec test case (TC-*), PGlite in memory, mocked Gemini
pnpm test:e2e      # Playwright against a production build
pnpm eval          # real-Gemini reply-interpretation evals (E-B01..E-B16) -> evals/REPORT.md
pnpm sim 200       # end-to-end simulator (E-C01..E-C09) -> sim/REPORT.md
pnpm fixtures      # regenerate Appendix D fixtures from the official template
pnpm traceability  # regenerate docs/TRACEABILITY.md
scripts/smoke.sh https://basil-brass-rsvp-two.vercel.app   # production smoke test (simulation mode)
```

Every scenario test ends with the Family A checker (`src/lib/evals/hard.ts`, E-A01..E-A17, including an independent re-implementation of the allocation) plus `rebuild_report() == sent report`.

## Results

| Gate                                                                                                                                        | Result                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vitest (one test per spec TC-*, plus rule-level, property, idempotency, History and simulator tests)                                        | **246 passed**                                                                                                                                                                             |
| Playwright (landing, upload errors, upload → dashboard, simulation console → report, History search/filters/detail/replay, previews/robots) | **6 passed**                                                                                                                                                                               |
| Coverage `src/lib/**`                                                                                                                       | **96.8 % lines**; 100 % on `mail/guard`, `engine/allocator`, `report/final`                                                                                                                |
| Golden scenario TC-X01                                                                                                                      | exactly 20 emails, specified order and timing, report byte-for-byte = spec 5.12 (also on production)                                                                                       |
| Family A (E-A01..E-A17)                                                                                                                     | runs after every scenario test, all 200 simulated events and the production database — 0 violations                                                                                        |
| Family B, real Gemini — [`evals/REPORT.md`](evals/REPORT.md)                                                                                | 280 replies: intent 99.6 %, explicit-decline recall 100 %, false-ATTENDING 0, opt-out 100 %, allergy recall 100 %, multilingual 100 %, stability 100 %, p95 4.2 s — **all 16 targets met** |
| Family C — [`sim/REPORT.md`](sim/REPORT.md)                                                                                                 | 200 events / 16 k guests: **200/200 exact headcounts**, 0 over-counts, MAE 0.000, report ≤ 60 s after close in 100 %                                                                       |
| Lighthouse (landing, production, 2 runs)                                                                                                    | Performance 99–100 · Accessibility 100 · Best Practices 100                                                                                                                                |
| Traceability — [`docs/TRACEABILITY.md`](docs/TRACEABILITY.md)                                                                               | 468 spec IDs; every rule, exception, TC and E-A row ✅ (F-flags that are off by default marked ⬜)                                                                                         |

## Operations

### Scheduler (Vercel Hobby plan)

The tick endpoint is `POST https://basil-brass-rsvp-two.vercel.app/api/cron/tick` with header `Authorization: Bearer <CRON_SECRET>`.
Vercel Hobby crons run once a day, so the primary 1-minute tick comes from **cron-job.org**:

1. Sign up (free) at https://cron-job.org and choose **Create cronjob**.
2. Title `basil-brass tick`; URL `https://basil-brass-rsvp-two.vercel.app/api/cron/tick`.
3. Schedule: **Every minute**.
4. **Advanced** → Request method **POST**; add header `Authorization` = `Bearer <CRON_SECRET>` (the value in Vercel → Project → Settings → Environment Variables).
5. Timeout 60 s; enable "Notify on failure". Save, then **Test run** — the response should be `{"ok":true,...}`.

Backups: `.github/workflows/tick.yml` (every 5 min; needs repo secrets `TICK_URL` and `CRON_SECRET`), the daily Vercel cron, and a lazy tick whenever a dashboard or History page is opened. Ticks are idempotent, so overlaps are harmless.

### Switch to real email (Gmail)

1. Use a Gmail/Google Workspace account with **2-Step Verification on**, then create a **16-character App Password** at https://myaccount.google.com/apppasswords. Never use the account's normal password.
2. In Vercel → Settings → Environment Variables set `MAIL_MODE=gmail`, `GMAIL_USER=<address>`, `GMAIL_APP_PASSWORD=<app password>`; redeploy.
3. Guests reply to `user+<token>@domain` plus-addresses; the inbox is read by IMAP on every tick. Caps: `MAX_EMAILS_PER_DAY` (450) and `MAX_GUESTS_PER_EVENT` (150).

## License

MIT — see [LICENSE](LICENSE).
