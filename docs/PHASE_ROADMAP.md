# Krikbuzz Live — Phase Roadmap

Each phase builds on the previous one and keeps the assignment's mandatory API contract unchanged:

| Method & path                           | Phase    |
| --------------------------------------- | -------- |
| `GET /api/health`                       | 1 (done) |
| `POST /api/auth/signup`                 | 1 (done) |
| `POST /api/auth/login`                  | 1 (done) |
| `GET /api/matches`                      | 1 (done) |
| `GET /api/matches/:id/balls?since=:seq` | 2        |
| WebSocket `/ws?matchId=:id&since=:seq`  | 3        |
| `POST /api/matches/:id/predictions`     | 4        |
| `GET /api/matches/:id/leaderboard`      | 4        |
| `POST /api/matches/:id/chat`            | 5        |
| `POST /api/matches/:id/ask`             | 5        |
| `POST /api/matches/:id/simulate`        | 2        |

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

## Phase 4 — Predictions and leaderboard (next)

- Prediction submission and locking at over start; one per fan per over; bucket scoring (10 exact / 3 adjacent / 0 otherwise) after each over.
- Leaderboard aggregation with per-match ranking and statistics.
- Live UI for the prediction panel, bucket selector, submitted state, points and leaderboard preview/full table.

## Phase 5 — Fan chat, moderation and AI features

- Real-time chat over the WebSocket; 5 messages per 10 seconds limit; AI moderation blocking abusive messages with HTTP 422; stored permitted messages.
- AI commentary provider abstraction (Gemini / Groq / OpenRouter / Bedrock) generating one line per ball from ball data only, with deterministic template fallback that never blocks delivery.
- Ask the Match answering strictly from persisted data, refusing unanswerable questions.
- UI: live chat with moderation feedback; Ask the Match chat with match context, suggested questions and grounded sources.

## Phase 6 — Complete frontend integration and product polish

- Replace every coming-soon state with live data; loading skeletons, empty and error states everywhere.
- Accessibility and responsive QA; consistent design audit across all screens.
- Match centre as the flagship broadcasting experience with contextual panels.

## Phase 7 — Testing, deployment, performance and bonus features

- Full contract/integration/e2e coverage, 50-client realtime evaluation test, load and performance tuning.
- Production deployment configuration, CI hardening, observability.
- Bonus features: richer statistics, prediction insights, multi-match navigation.
