# Krikbuzz Live — Engineering Handoff (Phases 4–6)

Date: 2026-12-27

## Where things stand

| Phase | Scope                                                    | Status                                                                                                           |
| ----- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1     | Foundation, auth, schema, design system                  | Complete (committed in `b2a6f04`)                                                                                |
| 2     | Cricket engine, transactional ball processing, simulator | Complete (committed in `b2a6f04`)                                                                                |
| 3     | Native WebSocket, Redis Pub/Sub, replay, reconnection    | Complete (committed in `b2a6f04`, tag `phase-3-complete`)                                                        |
| 4     | Over predictions, automatic scoring, leaderboard         | Complete (committed in `fa29dd2`)                                                                                |
| 5     | Fan chat + moderation, AI commentary, Ask the Match      | Complete (committed in `fa29dd2`)                                                                                |
| 6     | Product integration, polish, responsiveness, a11y, QA    | Complete (committed in `fa29dd2`)                                                                                |
| 7     | Deployment, CI, observability, bonus features            | Complete — see `docs/DEPLOYMENT.md`, `docs/SECURITY.md`, `docs/DISASTER_RECOVERY.md`, `docs/FINAL_EVALUATION.md` |

Nothing is pushed to a remote (no remote is configured). Phases 1–3 are committed in `b2a6f04`
(tag `phase-3-complete`); Phases 4–6 in `fa29dd2`; Phase 7 is committed on top of that on `main`.

> **Phase 7 summary:** production Dockerfiles + `docker-compose.prod.yml`, standalone worker
> (`apps/server/src/worker.ts`), CI/release GitHub Actions workflows, Prometheus metrics at
> `GET /api/metrics` + readiness worker status + alerting docs, security review, executed
> backup/restore drill, PWA (manifest/icons/service worker/offline fallback/install prompt),
> opt-in Web Push notifications with a durable outbox and preferences, Voice Ask the Match,
> durable AI innings summaries with a Match Centre panel, and a Profile page. See
> `docs/FINAL_EVALUATION.md` for the requirement-by-requirement evidence and
> `docs/DEPLOYMENT.md §8` for the honest list of items that could not be executed here
> (Docker builds, public deployment, GitHub Actions run, real AI/push credentials).

## Delivered in Phase 4 — Predictions and leaderboard

- `POST/GET /api/matches/:id/predictions`: wire buckets `0-5`, `6-10`, `11+`; one prediction per
  fan per innings per over (unique `(userId, inningsId, overNumber)`); the next unstarted over is
  selected from persisted `Ball.overNumber` state; submission and ball processing share the
  `SELECT … FOR UPDATE` lock on the `Match` row so the first delivery of the over locks
  predictions atomically (`PREDICTION_LOCKED`, `PREDICTION_ALREADY_EXISTS`,
  `PREDICTION_WINDOW_CLOSED`, `INVALID_PREDICTION`).
- Scoring inside the ball transaction when the over completes or the innings ends mid-over:
  actual runs = sum of `totalRuns` (extras included); 10 exact / 3 adjacent / 0 otherwise;
  conditional `updateMany … WHERE status = 'PENDING'` makes scoring idempotent; predictions for
  overs that will never be bowled are `VOID`; `reconcilePendingPredictions` runs at startup and
  every 15 s.
- `GET /api/matches/:id/leaderboard`: Prisma `groupBy` aggregation across all cycles/innings with
  deterministic tournament ranking (points → exact → adjacent → earliest achievement → userId),
  public fields only.
- UI: functional `PredictionPanel` on the Match Centre and Predictions page, prediction history and
  statistics, `LeaderboardPreview`, and a ranked Leaderboard with the current fan's standing.
  Realtime invalidation goes through the existing shared WebSocket (no polling, no extra socket).

## Delivered in Phase 5 — Chat, moderation, commentary, Ask the Match

- **Chat** (`modules/chat`): Redis Lua sliding-window limiter (5 messages / 10 s per user → 429
  `CHAT_RATE_LIMITED` + `Retry-After`), fail-closed AI moderation (503 `MODERATION_UNAVAILABLE`
  when the provider is missing or errors; 422 `MESSAGE_REJECTED` for abuse), approved-only
  persistence, cursor-paginated approved history (`GET /api/matches/:id/chat?before=&limit=`), and
  `{ type: "chat", message }` broadcast after commit on `krikbuzz:match:{id}:chat`.
- **AI commentary** (`modules/ai-commentary`): one durable outbox row per ball created inside the
  ball transaction; background worker claims due jobs (`PENDING → PROCESSING`), retries with
  exponential backoff, marks terminal `FAILED` after `COMMENTARY_MAX_ATTEMPTS`, recovers stale
  claims, publishes `{ type: "commentary", matchId, seq, commentary }` on completion, exposes
  completed lines + `failedSequences` via `GET /api/matches/:id/commentary`.
- **Ask the Match** (`modules/ask-match`): evidence built strictly from persisted rows;
  provider-independent answering with strict output validation, source checks, a fixed
  insufficient-information answer, untrusted-data prompt isolation and a Redis rate limit
  (10 questions / 60 s → 429 `AI_RATE_LIMITED`); no provider / provider failure → 503
  `AI_UNAVAILABLE`.
- **Provider abstraction** (`modules/ai`): one `AIProvider` interface with Gemini, Groq,
  OpenRouter (OpenAI-compatible), Bedrock (Converse + SigV4) and a deterministic `mock` adapter
  that is rejected in production. The API boots with no AI credentials; every non-AI feature keeps
  working and AI-backed paths degrade honestly.
- **UI**: chat panel loads the latest page of approved messages (`GET /api/matches/:id/chat`), moderation
  and rate-limit notices, reconnect-aware history refresh; commentary merged into the ball timeline
  with pending / completed / unavailable states; Ask page with suggested questions, sources,
  insufficient-data answers, retry-safe error handling.

## Delivered in Phase 6 — Integration, polish and quality

- **Admin dashboard**: `GET /api/admin/overview` now returns live data for simulator state, realtime
  clients, Redis publisher/subscriber readiness, commentary outbox counts / oldest open job / last
  failure, and the active AI provider + model. Removed all stale placeholder labels and fabricated
  health badges from `admin-view.tsx`.
- **Accessibility**: skip-to-content link, polite `aria-live` score/wicket announcements on the
  Match Centre, mobile navigation now includes the Admin destination for admins, labelled forms,
  existing reduced-motion CSS, colour never used as the sole signal.
- **Clarity**: demo match labelled `Demo · simulated feed` on Home and the Match Centre; failed
  commentary shown as “AI commentary unavailable for this delivery.”
- **Reconnect consistency**: `useChat` refetches approved chat history when the shared socket returns
  to LIVE, so messages posted during an outage appear after reconnect (ball replay is server-side).
- **Rate limits**: general API limiter 3000 req/min per IP, auth limiter 300 req/15 min per IP
  (in-memory per process); business limits are Redis-distributed (chat, ask, predictions). The
  earlier 600/min limit was exhausted by repeated parallel e2e runs and caused spurious failures.
- **Test-infra hardening**: e2e chat messages carry a per-run suffix, realtime integration tests
  filter by user/sequence so a dev server sharing Redis cannot pollute assertions.
- **Cross-feature E2E workflows A–F** (`apps/web/e2e/workflows.spec.ts`):
  - A — registration → logout/login → browse → live match → socket ball update → AI commentary.
  - B — predict from the Match Centre → saved + locked → duplicate rejected → over completes →
    actual runs / bucket / points verified against the API → leaderboard row shows the points.
  - C — chat history → approved message → 422 abusive rejection (never public) → rate-limit notice
    with retry feedback.
  - D — suggested question → grounded answer with sources → follow-up → insufficient-data answer →
    AI-unavailable 503 state (route-intercepted) keeps the question for retry.
  - E — two fans on the same match receive identical scores and chat; fan B's socket is cut off,
    chat + deliveries continue, B reconnects, replays missed balls and receives the missed chat.
  - F — admin provisions via `npm run db:seed` with a random per-run password → pause → status →
    resume → step → persisted ball verified → FAN is denied (UI + 403 on every simulate action).
- **Visual regression**: `apps/web/e2e/visual.spec.ts` with committed baselines for the login page
  (1440×900, 390×844), signup (1440×900), admin-required state (1366×768) and the Ask anonymous
  empty state (1440×900).
- **Responsive QA**: all 9 routes screenshotted at 1440×900, 1920×1080, 1366×768, 768×1024,
  390×844 and 360×800 — 0 horizontal overflow, 0 console errors (report:
  `artifacts/screenshots/phase6/report.json`, gitignored).
- **Dependencies**: `npm audit` reports 0 vulnerabilities. Scoped `overrides` in the root
  `package.json` bump two Prisma CLI tooling transitive dependencies (`prisma > mysql2` → 3.27.0,
  `@prisma/config > effect` → 3.22.6); `@hookform/resolvers` keeps its own `effect@4.2.2`.

## Verification (executed 2026-12-27)

| Check                            | Command / evidence                                                    | Result                                                                         |
| -------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Unit + contract + integration    | `npm test` — shared 22, cricket-engine 37, root 215                   | 274 passed, 0 failed                                                           |
| Browser e2e + visual + workflows | `npm run test:e2e` (API with `AI_PROVIDER=mock`, web `next start`)    | 35 passed (6 workers, 1.3 min)                                                 |
| Typecheck                        | `npm run typecheck`                                                   | 0 errors                                                                       |
| Lint                             | `npm run lint`                                                        | 0 errors, 1 pre-existing warning (`import()` type annotation in a shared test) |
| Formatting                       | `npm run format:check`                                                | clean                                                                          |
| Builds                           | `npm run build:packages`, `npm run build:server`, `npm run build:web` | success                                                                        |
| Vulnerability scan               | `npm audit`                                                           | 0 vulnerabilities                                                              |
| Prisma CLI after overrides       | `npx prisma validate`, `npx prisma migrate status`                    | valid / schema up to date                                                      |
| Responsive audit                 | `artifacts/screenshots/phase6/report.json`                            | 54/54 clean, 0 overflow                                                        |

## How to run locally

```bash
# PostgreSQL 18 on 127.0.0.1:5433 (no Docker in this environment), Redis on 127.0.0.1:6379
npm run redis:up
npm run db:generate && npm run db:deploy
# API with the deterministic mock AI adapter (development/test only)
AI_PROVIDER=mock REDIS_URL=redis://127.0.0.1:6379 npm run dev:server
npm run start:web   # or npm run dev:web
npm run test:e2e    # 35 Playwright tests
```

For a real model set `AI_PROVIDER=gemini|groq|openrouter|bedrock` with `AI_API_KEY` (and `AI_MODEL`
for Bedrock); see `.env.example` and `docs/DEVELOPMENT.md`. With no provider configured, chat
posting and Ask return 503 and commentary jobs end as `FAILED` — visible in the admin dashboard.

## Security review summary

| Area                | Finding                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passwords           | bcryptjs cost 12; hashes never returned or logged                                                                                                    |
| Tokens              | HS256 JWT with issuer/audience/expiry; secret ≥ 32 chars enforced at boot                                                                            |
| Cookies             | HttpOnly, SameSite=Lax, `Secure` via `AUTH_COOKIE_SECURE=true`; no tokens in localStorage                                                            |
| CSRF                | Cookie auth is SameSite=Lax; all mutating routes are JSON `POST`s; Bearer path unaffected                                                            |
| CORS                | Explicit allow-list (`CORS_ORIGINS`) with credentials; unknown origins refused                                                                       |
| RBAC                | Server-side `requireAuth` / `requireRole`; signup always FAN; admin only via seed                                                                    |
| Admin endpoints     | `GET /api/admin/overview`, `POST /api/matches/:id/simulate` — ADMIN only; FAN verified 403                                                           |
| Input validation    | Zod on every body/query/param; JSON body capped at 100 KB                                                                                            |
| Moderation          | Fail closed (503 `MODERATION_UNAVAILABLE`); rejected messages never persisted or broadcast                                                           |
| Rate limiting       | Redis Lua sliding window for chat / ask / predictions; in-memory per-IP limits for API/auth                                                          |
| WebSocket           | Origin allow-list, URL/param validation, read-only feed (no client actions over the socket)                                                          |
| Redis               | Separate pub/sub + command connections; rate limiter fails closed (503 `REDIS_UNAVAILABLE`)                                                          |
| SQL                 | Prisma parameterised queries only; no raw string interpolation                                                                                       |
| AI prompt injection | Evidence + question wrapped as untrusted data; strict Zod output parsing; grounding + sources validated; internal prompts never returned             |
| Secret handling     | `.env` gitignored; `.env.example` contains placeholders only; logs redact auth headers/cookies; admin overview exposes provider/model but never keys |
| Error leakage       | `AppError` taxonomy; unknown errors become generic 500 without stack traces                                                                          |
| Dependencies        | `npm audit` clean after scoped overrides                                                                                                             |

## Known notes and follow-ups for Phase 7

- **AI provider for demos**: run with `AI_PROVIDER=mock` locally to see approved chat, commentary and
  Ask answers end-to-end without external keys; it is rejected when `NODE_ENV=production`.
- **Chat replay**: the WebSocket replays balls only. Chat is reconciled by refetching the approved
  history on reconnect (`useChat`). Full history paging beyond the latest 50 messages on the
  dedicated `/chat` page is not implemented (the API supports `before=` cursors).
- **Dev database**: `krikbuzz_live` now contains users and admin accounts created by e2e runs
  (unique per run, never real data). It has not been reset.
- **In-memory limiters**: the per-IP API/auth limiters are per instance; move them to Redis if
  strict multi-instance enforcement is required.
- **Deployment/CI**: no CI workflow or production Docker/Compose stack for the web+API yet; Phase 7
  should add CI (typecheck, lint, unit/contract/integration with Postgres+Redis services, build,
  Playwright), production images and observability.
