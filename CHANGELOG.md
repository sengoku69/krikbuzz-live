# Changelog

All notable changes to Krikbuzz Live. The project follows a phase-based
release history; versions are tagged as `v1.<phase>.0` when released.

## [Unreleased] — production split-role deployment fixes

### Fixed

- **Web `/api/*` proxy now resolves `BACKEND_URL` at runtime**
  (`apps/web/app/api/[...path]/route.ts`) instead of baking the Docker Compose
  hostname `http://api:4000` into the Next.js build. One web image now works on
  any platform/private network; cookies and POST bodies are forwarded.
- **Standalone worker publishes realtime events to Redis**: `worker.js` now
  wires `RedisBallEventBus` (publisher-only) + `onBallCommitted` +
  `setRealtimeEventSink`, so balls, AI commentary and innings summaries produced
  in the dedicated worker reach API WebSocket clients immediately (previously
  only the 5 s PostgreSQL reconciliation loop delivered balls, and commentary /
  summary events were never published).
- **ADMIN simulator controls work across processes**: added the
  `SimulatorState` control row (migration
  `20261227060000_simulator_state_control`) with pause flag, atomic step
  requests and worker heartbeat. API instances without a local simulator route
  pause/step/resume through the row; readiness, admin overview, match payloads
  and metrics report the remote worker via its heartbeat.
- **Gemini default model** updated from the shut-down `gemini-2.0-flash` to
  `gemini-2.5-flash-lite`.

### Added

- Split-topology integration test (`tests/integration/split-topology.integration.test.ts`):
  standalone worker + API-only server, verifying live Redis fan-out and remote
  pause/step/resume.
- `docs/PRODUCTION_RUNBOOK.md`, `.env.production.example` and the manual,
  protected `.github/workflows/deploy-railway.yml` workflow (immutable SHA
  images, Railway pre-deploy migration, health verification, rollback by SHA).

## [v1.0.0] — 2026-12-27 — Phases 1–7 (first public release)

### Added — production infrastructure and CI/CD

- Multi-stage, non-root `Dockerfile` (API + WebSocket server, standalone
  background worker, migrate and seed roles) and `Dockerfile.web` (Next.js
  `output: 'standalone'`), with `.dockerignore`.
- `docker-compose.prod.yml` separating `postgres`, `redis`, `migrate` (one-shot),
  `api`, `worker` and `web` with health checks and persistent volumes.
- Standalone worker process (`apps/server/src/worker.ts`, `npm run start:worker`)
  running the durable outboxes and the single-leader simulator, with a `/health`
  endpoint; `WORKERS_ENABLED` role switch; shared `startBackgroundWorkers()`.
- `.github/workflows/ci.yml`: PostgreSQL 18 + Redis 8 services, typecheck, lint,
  format check, unit/contract/integration tests, server + web builds, dependency
  audit, and a Playwright e2e job against the production build.
- `.github/workflows/release.yml`: verification, GHCR image publishing, build
  artifacts and a manual, protected `production` deployment job.
- `.env.example` extended with push, summary worker, worker role, metrics,
  proxy and body-limit variables.

### Added — observability

- Dependency-free Prometheus metrics registry (`apps/server/src/lib/metrics.ts`)
  and `GET /api/metrics` (optional `METRICS_TOKEN`): HTTP requests/latency/errors,
  WebSocket connections, deliveries, replays, gaps and ball delivery latency,
  simulator/Redis/AI/push state, commentary/summary/notification outbox backlogs,
  moderation volume, prediction submissions/scoring, AI latency/failures.
- Readiness reports informational worker status; admin overview adds summary,
  notification and worker health.
- Documented alerting rules and hosting recommendation (`docs/DEPLOYMENT.md`,
  `docs/ARCHITECTURE.md`).

### Added — PWA

- Web app manifest, generated brand icons (192, 512, maskable, apple-touch,
  favicon), service worker with offline fallback page (`/offline`), install
  prompt on Home, offline connectivity banner and service-worker registration.
- API responses are never cached; cached scores are never shown as live.

### Added — push notifications (opt-in)

- Web Push (VAPID, `web-push@4.0.0`) with per-fan preferences, device
  subscriptions, durable `NotificationJob` outbox created inside the ball /
  scoring / summary transactions, background dispatch worker with retries and
  expired-subscription cleanup.
- Events: wickets, boundaries, over completion, match completion, personal
  prediction results and AI innings summaries.
- API: `GET /api/push/config`, `POST /api/push/subscribe|unsubscribe|test`,
  `GET/PUT /api/push/preferences`; Profile page notification controls.

### Added — voice Ask the Match

- Browser speech-to-text and optional spoken answers on the existing grounded
  `POST /api/matches/:id/ask` endpoint, with listening indicator, stop control,
  permission-denied and unsupported-browser messages; text input always remains.

### Added — AI innings summaries

- Durable per-innings outbox (`InningsSummary`, unique `inningsId`) created when
  an innings completes, verified evidence builder, grounded prompt and strict
  output validation, background worker with retries, `summary` WebSocket event
  and opt-in push notification.
- `GET /api/matches/:id/summaries?cycle=`; Match Centre panel labelled
  **AI-generated** with verified statistics shown separately and an honest
  unavailable state; previous-cycle summaries as the final result view.

### Added — profile, backups, tests, docs

- `GET/PATCH /api/profile` and the `/profile` page (account info, display-name
  update, real activity statistics, notification preferences).
- `npm run db:backup` / `npm run db:restore` scripts with a safety guard; an
  isolated-database recovery drill was executed (see `docs/DISASTER_RECOVERY.md`).
- `npm run test:load:api` (rate-limit-aware HTTP API load test) and
  `npm run push:keys` (VAPID key generator).
- 35 new root tests (`tests/unit/metrics.unit.test.ts`,
  `tests/unit/phase7.unit.test.ts`, `tests/integration/phase7.integration.test.ts`)
  and 8 new Playwright tests (`apps/web/e2e/phase7.spec.ts`).
- Documentation: `docs/DEPLOYMENT.md`, `docs/SECURITY.md`,
  `docs/DISASTER_RECOVERY.md`, `docs/FINAL_EVALUATION.md`, updated README,
  CLAUDE.md, API, ARCHITECTURE, DATA_MODEL, DEVELOPMENT and PHASE_ROADMAP.

### Changed

- `apps/server/src/server.ts` delegates background workers to
  `startBackgroundWorkers()`; `app.ts` configures push, operational state,
  metrics middleware, trust proxy and JSON body limit, and mounts the new
  routes.
- Ball processing and prediction scoring enqueue durable notification jobs
  inside the existing transactions (dedupe keys; failures never roll back).
- Innings completion enqueues an `InningsSummary` job inside the ball transaction.
- WebSocket protocol and Redis bus support the `summary` event on
  `krikbuzz:match:{id}:summary`.
- Frontend WebSocket URL is same-origin in production and `:4000` on loopback
  (or `NEXT_PUBLIC_WS_URL`); `apiRequest` uses `cache: 'no-store'`.
- Next.js config adds manifest/service-worker headers, metadata/Open Graph and
  apple icons; `output: 'standalone'` is opt-in via `NEXT_OUTPUT=standalone`.

### Fixed

- HTTP metric route labels now keep the full mount path for auth and match
  sub-routers (e.g. `/api/auth/me` instead of `/me`).
- Profile page long email values no longer cause horizontal overflow on mobile.
- Pre-existing lint warning in `apps/web/e2e/phase5.spec.ts` resolved.
- Release preparation: `docs/GIT_WORKFLOW.md`, `.gitleaks.toml` (allowlists only
  the deterministic test/CI placeholder JWT secrets), CI e2e runs with one
  worker and captures the Next.js server PID correctly, Gitleaks history scan clean.

## [fa29dd2] — Phases 4–6

- Over predictions (wire buckets `0-5`, `6-10`, `11+`) with locking at over
  start, automatic idempotent scoring (10 exact / 3 adjacent / 0) and a
  database-derived leaderboard with deterministic tie-breakers.
- Fan chat with Redis sliding-window rate limit (5 / 10 s), fail-closed AI
  moderation (422 for abuse, 503 when unavailable), cursor pagination and a
  `chat` WebSocket event.
- AI commentary durable per-ball outbox, background worker with retries,
  provider abstraction (Gemini, Groq, OpenRouter, Bedrock, dev/test-only mock)
  and a `commentary` WebSocket event.
- Grounded Ask the Match with evidence-only answers, exact insufficient-data
  response, prompt-injection resistance and a Redis rate limit (10 / 60 s).
- Phase 6 polish: admin dashboard live health, accessibility (skip link, polite
  score announcements, reduced motion, labelled forms), responsive QA at six
  viewports, cross-feature Playwright workflows A–F, visual regression
  baselines, chat history refresh on reconnect, security review and clean audit.

## [b2a6f04] — Phases 1–3

- Monorepo foundation, authentication (JWT Bearer + HttpOnly cookie, FAN/ADMIN),
  PostgreSQL + Prisma schema and migrations, seed script, Express API with
  Helmet/CORS/rate limits/error taxonomy, Next.js design system.
- Cricket engine package, transactional ball processing with the `Match` row
  lock, always-running persistent `demo` match (≥ 1 ball every 3 s, continuous
  cycles, PostgreSQL advisory-lock single leader) and `GET /api/matches/:id/balls`.
- Native WebSocket `/ws?matchId=:id&since=:seq`, Redis Pub/Sub fan-out,
  race-free replay, gap recovery, duplicate suppression, periodic reconciliation,
  slow-consumer protection, client reconnect with backoff + jitter and
  LIVE/SYNCING/RECONNECTING/DEGRADED/DISCONNECTED indicators, 50-client load
  test and two-instance distributed realtime test.
