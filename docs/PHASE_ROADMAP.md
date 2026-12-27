# Krikbuzz Live — Phase Roadmap

Each phase builds on the previous one and keeps the assignment's mandatory API contract unchanged:

| Method & path                           | Phase    |
| --------------------------------------- | -------- |
| `GET /api/health`                       | 1 (done) |
| `POST /api/auth/signup`                 | 1 (done) |
| `POST /api/auth/login`                  | 1 (done) |
| `GET /api/matches`                      | 1 (done) |
| `GET /api/matches/:id/balls?since=:seq` | 2 (done) |
| WebSocket `/ws?matchId=:id&since=:seq`  | 3 (done) |
| `POST /api/matches/:id/predictions`     | 4 (done) |
| `GET /api/matches/:id/leaderboard`      | 4 (done) |
| `POST /api/matches/:id/chat`            | 5 (done) |
| `POST /api/matches/:id/ask`             | 5 (done) |
| `POST /api/matches/:id/simulate`        | 2 (done) |

## Phase 1 — Foundation, authentication and UI system (complete)

- npm-workspaces monorepo, TypeScript, ESLint, Prettier, Vitest, Playwright.
- PostgreSQL + Prisma 7 schema, initial migration, seed script, Docker Compose for PostgreSQL + Redis.
- Express 5 API: env validation, pino logging, Helmet, CORS, rate limiting, error taxonomy, `/api/health`.
- Auth: signup, login, logout, `/api/auth/me`, JWT Bearer + HttpOnly cookie session, FAN/ADMIN role enforcement, admin provisioning via seed.
- Next.js frontend with the locked dark broadcast design system: login, signup, home/matches, live match centre shell, predictions, leaderboard, fan chat, ask the match, admin dashboard — future features shown as clearly labelled coming-soon states.
- Tests: shared unit tests, cricket-engine unit tests, API contract tests, database integration tests, browser smoke tests.

**Acceptance:** health/signup/login/me work; duplicate email rejected; JWT, expiry and role restrictions tested; typecheck, lint, format, tests, server build and web build all pass.

## Phase 2 — Cricket engine, ball processing and persistent live feed (complete)

- Wired `@krikbuzz/cricket-engine` into a transactional ball-processing service (row lock + single transaction).
- `POST /api/matches/demo/simulate` (ADMIN only): step / pause / resume / status; always-running demo match with at least one ball every 3 seconds, continuous innings/cycle loop with non-resetting sequence.
- `GET /api/matches/:id/balls?since=:seq` with ordered replay and pagination.
- Match centre UI: real scoreboard, batters, bowler, last six, ball-by-ball timeline from persisted data (temporary HTTP polling).
- Admin: live simulator controls and match state go live.
- PostgreSQL advisory lock ensures a single simulator worker across instances.

## Phase 3 — Native WebSocket, reconnection, replay and Redis scaling (complete)

- Native `ws` server at `/ws?matchId=:id&since=:seq`; `{ type: "ball", seq, ball }` envelopes with increasing `seq` (publish-after-commit).
- Redis Pub/Sub fan-out (`krikbuzz:match:{matchId}:balls`) across API instances; separate publisher/subscriber connections; heartbeat/ping; readiness endpoint.
- Race-free replay sync, gap recovery from PostgreSQL, duplicate suppression, periodic reconciliation, slow-consumer protection, Redis outage recovery.
- Client reconnect with exponential backoff + jitter, `since`-based replay, cursor persistence, online/visibility reconnect; LIVE/SYNCING/RECONNECTING/DEGRADED/DISCONNECTED indicator.
- 50-client load test (`npm run test:load`) and two-instance distributed test: every ball to every client in < 1s.
- Admin realtime connection diagnostics.

## Phase 4 — Predictions and leaderboard (complete)

- Prediction submission and locking at over start (shared SQL row lock with ball processing); one per fan per innings per over; wire buckets `0-5` / `6-10` / `11+`.
- Transactional automatic scoring when the over completes (or the innings ends mid-over), 10 exact / 3 adjacent / 0 otherwise, extras included, idempotent + reconciliation.
- Leaderboard aggregation across all cycles with competition ranking and deterministic tie-breakers; user prediction history and statistics.
- Live UI: functional prediction panel in the Match Centre and Predictions page, live leaderboard with current-user standing, realtime invalidation over the shared WebSocket.

## Phase 5 — Fan chat, moderation and AI features (complete)

- Fan chat: `POST /api/matches/:id/chat` with Redis-distributed sliding-window rate limit (5 messages / 10 s → 429 `CHAT_RATE_LIMITED`, `Retry-After`), fail-closed AI moderation (provider missing/erroring → 503 `MODERATION_UNAVAILABLE`, abusive content → 422 `MESSAGE_REJECTED`), approved-only persistence, cursor pagination (`GET /api/matches/:id/chat?before=&limit=`), and a `chat` WebSocket event published after commit.
- AI commentary: durable per-ball outbox row created in the ball transaction; a background worker claims jobs, generates via the provider adapter with retries/backoff and terminal `FAILED` state, retries never duplicate a record (unique `(matchId, ballSequence)`), and a `commentary` WebSocket event is published on completion; `GET /api/matches/:id/commentary`.
- Ask the Match: `POST /api/matches/:id/ask` grounded strictly in persisted match evidence (score, innings, batters, bowlers, last over, recent deliveries, fall of wickets, partnership, chase) with an exact insufficient-information response, prompt-injection-resistant prompt structure, source validation, and a Redis rate limit (10 questions / 60 s → 429 `AI_RATE_LIMITED`).
- Provider-independent AI adapter (`AIProvider`: `moderateMessage`, `generateCommentary`, `answerMatchQuestion`) with Gemini, Groq, OpenRouter and Bedrock implementations plus a test/dev-only `mock` provider; the app boots without any AI credentials.
- UI: realtime chat panel/page with moderation/rate-limit notices, commentary in the ball timeline (pending / completed / failed states), and the Ask the Match conversation page with suggestions and sources.
- Tests: unit (AI parsers, retries, mock grounding), contract (chat, moderation, ask, commentary, realtime events), integration (outbox retries/exhaustion, Redis-distributed chat limits, two-instance broadcast), and Playwright e2e.

## Phase 6 — Complete product integration, polish and quality (complete)

- Audit Phases 1–5 and remove leftover placeholder/phase labels (admin dashboard now reports real Redis, WebSocket, AI provider and commentary outbox health).
- Accessibility (skip link, polite score announcements, reduced motion, labelled forms), responsive QA at 1440×900, 1920×1080, 1366×768, 768×1024, 390×844 and 360×800, demo-match labelling, error/loading/empty states everywhere.
- Cross-feature Playwright workflows A–F (`apps/web/e2e/workflows.spec.ts`), screenshots + visual checks at every target viewport (1440×900, 1920×1080, 1366×768, 768×1024, 390×844, 360×800), visual regression baselines (`apps/web/e2e/visual.spec.ts`), security review (`npm audit` clean via scoped Prisma-tooling overrides) and the full regression suite.
- Chat history is refetched when the shared socket returns to LIVE so messages posted while a client was offline still appear after reconnect (ball events are replayed by the server; chat is reconciled from the approved history API).

## Phase 7 — Production readiness, CI/CD, observability and bonus features (complete)

- **Production architecture & deployment**: documented hosting comparison and recommendation (`docs/DEPLOYMENT.md`), multi-stage non-root `Dockerfile` (API + standalone worker + migrate/seed roles) and `Dockerfile.web` (Next.js standalone), `docker-compose.prod.yml` with separated `migrate` / `api` / `worker` / `web` roles, production env validation (`.env.example`), `WORKERS_ENABLED` role switch, standalone worker process (`apps/server/src/worker.ts`) with a health endpoint, graceful shutdown.
- **CI/CD**: `ci.yml` (typecheck, lint, format, unit/contract/integration with PostgreSQL 18 + Redis 8 services, server + web builds, audit, Playwright e2e job) and `release.yml` (verify, publish `ghcr.io` API/web images, build artifacts, manual protected `production` deployment job).
- **Security**: full review in `docs/SECURITY.md`; `npm audit` clean (all + production); no secrets in repository or history; scoped Prisma-tooling overrides retained; metrics token option.
- **Observability**: dependency-free Prometheus registry (`GET /api/metrics`, optional `METRICS_TOKEN`) covering HTTP count/latency/errors, WebSocket connections/replays/gaps/deliveries, ball delivery latency, simulator/Redis/AI/push state, commentary/summary/notification outbox backlogs, moderation volume, prediction submissions/scoring and AI latency/failures; readiness reports worker status; structured pino JSON logs with redaction; alerting rules documented (`docs/DEPLOYMENT.md`, `docs/ARCHITECTURE.md`).
- **Performance & reliability**: 50-client WebSocket load test executed (0 missing/duplicate/out-of-order, max latency 17 ms locally), HTTP API load test script (`npm run test:load:api`, rate-limit aware), backup/restore scripts (`npm run db:backup` / `db:restore`) with an executed isolated-database recovery drill (`docs/DISASTER_RECOVERY.md`), Redis outage and restart recovery verified by integration tests.
- **PWA**: `manifest.webmanifest`, generated brand icons (192/512/maskable/apple), service worker (`public/sw.js`) with offline fallback page (`/offline`), install prompt on Home, offline connectivity banner; API responses are never cached and cached scores are never shown as live.
- **Push notifications**: opt-in Web Push (VAPID, `web-push`), durable `NotificationJob` outbox created atomically with balls/scoring/summaries, background worker with retries and expired-subscription cleanup, events for wickets, boundaries, over completion, match completion, prediction results and AI summaries; profile notification preferences UI; `GET /api/push/config|preferences`, `POST /api/push/subscribe|unsubscribe|test`.
- **Voice Ask the Match**: browser Web Speech API speech-to-text and optional speech synthesis on the existing grounded `/ask` endpoint; mic start/stop, listening indicator, permission-denied and unsupported-browser messages, keyboard-accessible text input remains; no recordings stored.
- **AI innings summary**: durable per-innings outbox created in the ball transaction when an innings completes, verified evidence builder (score, wickets, overs, top batters/bowlers, boundary share, over progression, best over, top partnership, fall of wickets, chase context), grounded provider prompt with strict output validation, background worker with retries, `summary` WebSocket event, push notification, `GET /api/matches/:id/summaries`, Match Centre panel with verified stats shown separately from the AI narrative and honest unavailable state.
- **Final UX**: Profile page (account info, name update, real activity stats, notification preferences, push opt-in), PWA install prompt, offline banner, previous-cycle final result summaries, improved metadata/Open Graph/apple-touch icons.
- **Release management**: `CHANGELOG.md`, `docs/FINAL_EVALUATION.md`, updated README/API/ARCHITECTURE/DATA_MODEL/DEVELOPMENT/SECURITY/DEPLOYMENT/DISASTER_RECOVERY.
