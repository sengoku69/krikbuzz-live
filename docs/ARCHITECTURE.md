# Krikbuzz Live — Architecture

## Overview

Krikbuzz Live is a real-time cricket match centre built as an npm-workspaces monorepo:

```
apps/web (Next.js App Router)  ──/api proxy──▶  apps/server (Express + ws)  ──▶  PostgreSQL (Prisma)
        │                                                │
        └────────────── shared types/schemas ◀───────────┘
                                                         └──▶ Redis (Pub/Sub fan-out + sliding-window rate limits)
                                                         └──▶ AI providers (Gemini / Groq / OpenRouter / Bedrock, optional)
```

| Layer    | Technology                                                                                                                       | Responsibility                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Web      | Next.js 16 (App Router), React 19, Tailwind CSS 4, shadcn-style primitives, TanStack Query, React Hook Form + Zod, Framer Motion | UI, design system, forms, server-state cache             |
| API      | Express 5, TypeScript, Zod, Helmet, express-rate-limit, pino                                                                     | REST API, auth, validation, error taxonomy               |
| Data     | PostgreSQL 18, Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`)                                                       | Relational persistence, migrations                       |
| Realtime | Native `ws` WebSocket + Redis Pub/Sub                                                                                            | Ball broadcasts, replay, horizontal scaling (Phases 2–3) |
| Engine   | `@krikbuzz/cricket-engine` (pure TypeScript)                                                                                     | Legal-ball counting, extras, wickets, run rates          |
| Shared   | `@krikbuzz/shared`                                                                                                               | Types, Zod schemas, constants, prediction scoring        |

## Frontend architecture

- **`apps/web/app`** — route segments only (thin server components rendering feature views). `app/providers.tsx` wires TanStack Query, Auth, Tooltip and Sonner toasts.
- **`apps/web/features/*`** — one folder per product area (`auth`, `matches`, `predictions`, `leaderboard`, `chat`, `ask`, `admin`). Feature views contain presentation and form state; no business rules live in components.
- **`apps/web/components`** — reusable primitives: `ui/` (button, card, badge, input, skeleton), `layout/` (app shell, brand), `shared/` (empty/error states, loading).
- **`apps/web/services`** — typed API client (`api-client.ts`) and per-domain services. All browser requests are same-origin `/api/*`, proxied by Next.js rewrites to `BACKEND_URL`. No token is stored in `localStorage`; the backend sets an HttpOnly `SameSite=Lax` cookie and the browser sends it automatically.
- **`apps/web/hooks`** — `useAuth` (TanStack Query backed), extensible for future realtime hooks.
- **Design system** — tokens are declared once in `styles/globals.css` via Tailwind v4 `@theme inline` (background `#080D18`, surfaces `#0D1422/#111B2B/#162236`, border `#25334A`, accent `#B9F36B`, live `#FF4757`, info `#54B8E8`, success/warning). Geist Sans + Geist Mono, with tabular numerals for scoreboards. Desktop: fixed sidebar + top bar; mobile: bottom navigation with 6 destinations and no horizontal overflow.

## Backend architecture

```
apps/server/src
├── app.ts              createApp(env) — middleware stack + router mounting (testable without listening)
├── server.ts           HTTP listener + graceful shutdown
├── config/             env.ts (Zod-validated environment), logger.ts (pino with redaction)
├── middleware/         auth.ts (attachUser, requireAuth, requireRole), errorHandler.ts, rateLimit.ts
├── modules/
│   ├── health/         GET /api/health
│   ├── auth/           routes, service, token service, password service, mapper
│   ├── matches/        public list/detail + live routes (balls, simulate)
│   ├── simulator/      engine-backed delivery processor, persistent demo simulator, worker lock
│   ├── predictions/    prediction context/submission/state, transactional scoring, reconciliation
│   ├── leaderboard/    match leaderboard aggregation (groupBy + pure ranking)
│   ├── chat/           fan chat submission, moderation gate, cursor-paginated history
│   ├── moderation/     fail-closed AI moderation service
│   ├── ai/             provider interface, adapters (gemini/groq/openrouter/bedrock/mock), prompts, parsers, registry
│   ├── ai-commentary/  durable per-ball outbox worker + commentary history
│   ├── ask-match/      evidence builder + grounded Ask the Match service
│   ├── health/         /api/health + /api/health/ready diagnostics
│   └── admin/          ADMIN-only overview (counts, simulator, realtime/Redis, commentary, AI status)
├── websocket/          BallFeedHub, Redis pub/sub bus, replay, protocol, notifiers
├── lib/                prisma.ts (singleton with PrismaPg adapter), redis-commands.ts (Lua rate limiter)
└── utils/              errors.ts (AppError hierarchy), http.ts (parseOrThrow, asyncHandler)
```

- **Error taxonomy** — every error is an `AppError` subclass serialised to `{ error: { code, message, details? } }`. Unknown errors become a generic 500 without leaking stack traces.
- **Validation at boundaries** — Zod schemas in `@krikbuzz/shared/schemas` are shared by client forms and server handlers (`parseOrThrow`).
- **Auth** — bcryptjs (cost 12) for hashing; JWT HS256 with issuer/audience and configurable expiry. `attachUser` accepts either `Authorization: Bearer <token>` (API clients, evaluator tests) or the HttpOnly session cookie (browser). `requireAuth` / `requireRole('ADMIN')` enforce access server-side; role checks in the UI are cosmetic only.
- **Signup hardening** — the role is hard-coded to `FAN`; any `role` in the request body is ignored by the Zod object schema (unknown keys are stripped). Admin accounts are provisioned only by `npm run db:seed` with `ADMIN_PASSWORD` from the environment.
- **Security middleware** — Helmet, explicit CORS allow-list with credentials, 100 KB JSON limit, 3000 req/min per-IP API limiter, 300 req/15 min per-IP auth limiter (both in-memory per process), pino redaction of authorization/cookie/password/token fields.
- **Rate limiting** — general/auth HTTP limits are in-memory per process; business limits that must hold across instances (chat 5 messages / 10 s per user, Ask 10 questions / 60 s per user, predictions 120 / min per user) use a Redis sorted-set sliding window (`apps/server/src/lib/redis-commands.ts`, atomic Lua script) with `429` + `Retry-After` + `error.retryAfterSeconds`.

## Database architecture

PostgreSQL via Prisma 7 with driver adapters. Schema entities: `User`, `Team`, `Player`, `Match`, `Innings`, `Ball`, `Prediction`, `ChatMessage`, `Commentary`. See `docs/DATA_MODEL.md` for the full model and constraint rationale.

Key decisions:

- `Match` carries a denormalised current-innings scoreboard and a `sequence` counter. Every appended `Ball` gets `sequence = previous + 1` inside the same transaction that updates the scoreboard, guaranteeing strictly increasing sequences per match.
- `Ball` is unique on `(matchId, sequence)` and `(inningsId, sequence)` so duplicate deliveries are impossible.
- `Prediction` is unique on `(matchId, userId, inningsNumber, overNumber)` — one prediction per fan per over.
- `Commentary` references `Ball` through the composite `(matchId, ballSequence)` foreign key.
- `onDelete: Cascade` from `Match` to innings/balls/predictions/chat/commentary; `Restrict` from `Team` to matches to protect history.
- Indexes cover status listing, match timeline, leaderboard aggregation and chat pagination.

## Persistent simulator and live feed (Phase 2)

- **Simulator module** (`apps/server/src/modules/simulator/`): `generator.ts` (deterministic mulberry32 seeded outcomes — dots, 1–6, wides, no-balls, byes, leg-byes, wickets), `delivery.service.ts` (single transactional ball processor), `simulator.service.ts` (lifecycle, scheduling, pause/resume/step), `worker-lock.ts` (PostgreSQL advisory lock), `demo-data.ts` (idempotent demo teams/players/match), `simulator.state.ts` (in-process runtime state), `simulator.registry.ts` (process-wide instance).
- **Transactional delivery**: `processDelivery` opens one Prisma transaction, takes `SELECT ... FOR UPDATE` on the `Match` row, reads current innings state, applies the pure `@krikbuzz/cricket-engine` transition, inserts the `Ball` with `sequence = match.sequence + 1`, updates innings totals/striker/bowler, updates the match scoreboard, and handles innings/cycle transitions. Any failure rolls the whole transaction back. An in-process mutex serialises deliveries for the same match; the row lock serialises across processes.
- **Always-running demo match**: the API server starts the simulator automatically when `SIMULATOR_AUTOSTART` is not `false`. A `PostgreSQL` session advisory lock (`SIMULATOR_LOCK_KEY`) guarantees exactly one worker across all API instances; other instances stand by and take over if the lock holder dies (PostgreSQL releases the lock when the connection drops). Deliveries are scheduled only after the previous one completes (no overlap, no catch-up bursts); failures are logged and retried after the interval.
- **Continuous cycles**: a T20 demo cycle is two innings of up to 120 legal balls / 10 wickets (chase ends when the target is reached). On completion the cycle is recorded in `MatchCycle`, the result evaluated (`CHASING_WON` / `DEFENDING_WON` / `TIE`), `Match.cycleNumber` increments, a new cycle's innings are created, and all historical balls remain with a never-resetting `sequence`.
- **Ball history API**: `GET /api/matches/:id/balls?since=:seq&limit=:n` returns committed balls after `since` in ascending sequence order with `hasMore` pagination.
- **Admin control**: `POST /api/matches/:id/simulate` (ADMIN only) supports `step`, `pause`, `resume`, `status`; manual steps share the same pipeline as automatic deliveries.
- **Temporary frontend transport**: until Phase 3, the match centre and home page poll REST endpoints (~1s / 2s while the page is visible) via TanStack Query, fetching only balls with `sequence > lastSequence` and a bounded initial window. This is explicitly labelled in the UI as temporary HTTP polling.

## Predictions and leaderboard (Phase 4 — implemented)

- **Modules**: `apps/server/src/modules/predictions/` (`predictions.service.ts` — context/window, submission, user state; `scoring.service.ts` — over runs, transactional scoring, voiding, reconciliation; `predictions.mapper.ts`; `predictions.routes.ts`) and `apps/server/src/modules/leaderboard/` (`leaderboard.service.ts`, `leaderboard.routes.ts`).
- **Window**: derived from persisted state — the active `IN_PROGRESS` innings of the current cycle, and the next unstarted over is `max(Ball.overNumber) + 1`. A wide/no-ball starts an over because it carries the new `overNumber` even though `legalBalls` does not advance. Predictions are only accepted for that next over of the active innings.
- **Locking & concurrency**: `submitPrediction` and `processDelivery` both lock the `Match` row with `SELECT ... FOR UPDATE` inside their transaction, so a prediction submitted before the first ball of its over commits is accepted, and one racing after that ball commits is rejected with `PREDICTION_LOCKED`. Duplicate submissions for the same innings/over are prevented by the unique constraint `(userId, inningsId, overNumber)`.
- **Scoring**: inside the ball transaction, when a legal delivery completes an over (`outcome.overCompleted`) or the innings ends (`outcome.inningsCompleted`), `scoreOverPredictions` computes the over's actual runs (sum of `totalRuns` of all deliveries in that over, extras included) and updates every `PENDING` prediction with `actualRuns`, `actualBucket`, `points` (10 exact / 3 adjacent / 0 otherwise), `status = SCORED` and `scoredAt` using conditional updates — idempotent by construction. Pending predictions for overs that will never be bowled are marked `VOID`. `reconcilePendingPredictions` runs at startup and every `PREDICTION_RECONCILE_INTERVAL_MS` (default 15 s) as a safety net.
- **Leaderboard**: `GET /api/matches/:id/leaderboard` aggregates `SCORED` predictions for the match across all innings/cycles with Prisma `groupBy` queries (points, exact = points 10, adjacent = points 3, achievedAt = max `scoredAt` of positive-point predictions) and ranks them with `rankLeaderboard` (shared pure function): points → exact → adjacent → earliest achievement → userId, competition ranking. Only public fields are exposed.
- **Frontend**: `features/predictions/prediction-panel.tsx` (functional panel in the Match Centre and Predictions page), rewritten `predictions-view.tsx` and `leaderboard-view.tsx`, and `leaderboard-preview.tsx`. The existing shared WebSocket connection invalidates `prediction-state` and `leaderboard` queries on each committed ball (no extra sockets, no polling for the Match Centre).

## Realtime architecture (Phase 3 — implemented)

**Modules** (`apps/server/src/websocket/`): `websocket.server.ts` (upgrade handling, connection lifecycle, heartbeat timer), `websocket.registry.ts` (`BallFeedHub` — ordered per-client delivery, replay sync, gap recovery, reconciliation, slow-consumer protection), `websocket.replay.ts` (PostgreSQL replay source, bounded batches), `websocket.publisher.ts` (`RedisBallEventBus` — separate publisher/subscriber connections), `websocket.protocol.ts` (message builders + validation), `websocket.validation.ts` (upgrade parameter validation), `websocket.types.ts`, `ball-events.notifier.ts` (publish-after-commit hook), `realtime.registry.ts` (process-wide server/hub access for readiness and admin stats).

**Publish-after-commit**: `processDelivery` calls `notifyBallCommitted(ball)` only after its Prisma transaction commits. The server subscribes and publishes `{ type: "ball", seq, ball }` to `krikbuzz:match:{matchId}:balls`. A ball that rolls back is never broadcast. Every instance (including the publisher) receives the event through its own Redis subscriber, so there is a single fan-out path and no duplicate broadcast.

**Single worker**: the simulator leader is chosen by the PostgreSQL advisory lock (`SIMULATOR_LOCK_KEY`). Other instances run the WebSocket server but no simulator; they receive balls via Redis and replay from PostgreSQL.

**Connection sync algorithm** (race-free):

1. Upgrade validated (`matchId`, `since`, origin, URL length); unknown matches rejected with 404.
2. The client is registered in `syncing` state. The hub is already subscribed to Redis, so any ball committed from this point is published and buffered for this client.
3. Read the PostgreSQL high-water sequence.
4. Replay every persisted ball in `(since, highWater]` in ascending batches of 100 (yielding to the event loop between batches), sending a `replay` notice first.
5. Switch to `live`, send `subscribed`, then drain the buffer sorted by sequence, filling any gaps from PostgreSQL.
6. Live events: `seq <= lastSent` → duplicate dropped; `seq > lastSent + 1` → gap filled from PostgreSQL before the event; otherwise sent immediately. A per-client promise chain preserves ordering.

**Resilience**:

- Duplicate Redis messages are discarded by sequence.
- Missed Redis publications (Redis outage) are recovered by a periodic reconciliation (every `REALTIME_RECONCILE_INTERVAL_MS`, default 5s) that compares each live client's cursor with the PostgreSQL high-water mark.
- Redis reconnects automatically (backoff up to 3s); while down, the hub reports DEGRADED and pushes an updated `subscribed` event with `degraded: true`; the simulator keeps persisting.
- Slow consumers: if `ws.bufferedAmount` exceeds 1 MB (or the sync buffer exceeds 500 events) the connection is closed with 1013 and the client reconnects with replay.
- Heartbeats: protocol-level `ws.ping()` every 30s plus an application `{type:"ping"}`; connections that do not answer within the timeout are terminated.
- Graceful shutdown closes all sockets (1001), the WebSocket server, Redis connections, the simulator lock and Prisma.

**Client** (`apps/web/services/realtime.ts` + `apps/web/hooks/use-live-match-socket.ts`): one shared WebSocket per match (ref-counted `MatchSocketClient`), connecting to `/ws?matchId=:id&since=<lastSeq>` on the API origin (`NEXT_PUBLIC_WS_URL` overrides). It validates every message, ignores duplicates, detects gaps (closes and reconnects with `since` so the server replays), persists a non-sensitive cursor in `sessionStorage`, reconnects with exponential backoff + jitter (1s → 2s → 4s → 8s → 16s, capped 30s), and reconnects immediately on `online` and tab visibility. The Match Centre replaces polling with this socket: ball events update the timeline and trigger a REST refetch of the server-computed match summary so the scoreboard always reflects persisted state. Connection states shown in the UI: LIVE, SYNCING, RECONNECTING, DEGRADED, DISCONNECTED.

## Cricket engine

`packages/cricket-engine` is pure and I/O-free:

- `isLegalDelivery` — wides and no-balls are not legal balls; byes and leg-byes are.
- `applyDelivery` — returns new innings state, over/delivery numbers, over completion, innings completion (10 wickets or 120 legal balls for a 20-over innings).
- `shouldSwapStrike`, `computeRunRate`, `computeRequiredRunRate`, `formatOvers`, `targetFor`.

Persistence wraps the engine inside a Prisma transaction; the engine itself stays fully unit-tested.

## Redis usage

- **Pub/Sub** for realtime fan-out across instances: `krikbuzz:match:{matchId}:balls`, `krikbuzz:match:{matchId}:chat`, `krikbuzz:match:{matchId}:commentary` (each API instance pattern-subscribes to all three).
- **Distributed rate limits**: chat (5 messages / 10 s per user), Ask the Match (10 questions / 60 s per user) and prediction submissions (120 / min per user) run as atomic Lua sliding-window scripts on a dedicated command connection; if Redis is unreachable the chat/ask limits fail closed with 503 rather than silently allowing unlimited traffic.
- Readiness (`/api/health/ready`) and the admin overview report Redis publisher/subscriber state truthfully.

## Fan chat, moderation, commentary and Ask the Match (Phase 5 — implemented)

- **Chat** (`modules/chat/`): `POST /api/matches/:id/chat` → identity → Zod validation → Redis rate limit (`CHAT_RATE_LIMITED`, 429) → AI moderation → persist only `APPROVED` messages → publish `{ type: "chat", message }` on `krikbuzz:match:{id}:chat` after commit. `GET /api/matches/:id/chat?before=&limit=` returns approved messages newest-first with an opaque id cursor (`hasMore`, `nextCursor`); rejected messages are never persisted or broadcast.
- **Moderation** (`modules/moderation/`): fail-closed. If no provider is configured or the provider errors/times out, the request returns `503 MODERATION_UNAVAILABLE`; a rejected message returns `422 MESSAGE_REJECTED`. Unmoderated content is never approved.
- **AI commentary** (`modules/ai-commentary/`): the ball transaction inserts one durable outbox row (`Commentary` with `generationStatus = PENDING`, unique `(matchId, ballSequence)`). A background worker (`startCommentaryWorker`, polled every `COMMENTARY_WORKER_INTERVAL_MS`) claims due jobs with a conditional update (`PENDING → PROCESSING`), calls the provider with the ball facts only, validates the output and marks the row `COMPLETED`; failures are retried with exponential backoff (`2^attempts` seconds capped at 30 s) and become terminal `FAILED` after `COMMENTARY_MAX_ATTEMPTS`. Stale `PROCESSING` claims are recovered after 60 s. On completion the worker publishes `{ type: "commentary", matchId, seq, commentary }` on `krikbuzz:match:{id}:commentary`. Commentary generation never blocks ball processing or the scoreboard.
- **Ask the Match** (`modules/ask-match/`): `POST /api/matches/:id/ask` → Redis rate limit (10 / 60 s → `429 AI_RATE_LIMITED`) → `buildMatchEvidence` reads the current persisted score, innings, batters, bowlers, last over, recent deliveries, fall of wickets, partnership, chase equation and top performers → provider → strict output validation. Answers are grounded in the evidence; when the data cannot answer, the fixed insufficient-information sentence is returned. Prompts wrap untrusted evidence/question data in explicit tags and instruct the model to ignore embedded instructions; returned `sources` must reference known evidence sections. Missing/failed provider → `503 AI_UNAVAILABLE` (the app still boots and serves every other feature without AI credentials).
- **Provider abstraction** (`modules/ai/`): one `AIProvider` interface (`moderateMessage`, `generateCommentary`, `answerMatchQuestion`) with adapters for Gemini, Groq, OpenRouter (OpenAI-compatible) and Bedrock (Converse + SigV4), a retry/timeout wrapper (`withAIAttempts`), strict Zod output parsers, and a deterministic `MockAIProvider` that is rejected when `NODE_ENV=production`. `configureAI(env)` builds the provider once at app creation; the admin overview reports the active provider/model (never keys).

## Scalability decisions

- Stateless API instances behind a load balancer; realtime fan-out via Redis Pub/Sub.
- Database indexes aligned with hot queries; scoreboard denormalised on `Match` to avoid aggregation on every read.
- WebSocket clients grouped by match id in memory per instance; payloads are small JSON ball events.
- Next.js serves static routes from CDN; `/api` proxy is the only dynamic path.
- Rate limits and connection counts are exposed to admins for capacity monitoring.

## Security decisions

- Passwords: bcryptjs cost 12; never logged or returned (`toPublicUser` strips `passwordHash`).
- Tokens: HS256 JWT signed with an env secret (≥ 32 chars enforced at boot), issuer/audience checked, expiry enforced; invalid/expired tokens are rejected with 401.
- Browser sessions: HttpOnly, SameSite=Lax cookie; `Secure` flag controlled by `AUTH_COOKIE_SECURE=true` in HTTPS deployments. No tokens in localStorage.
- Authorization: server-side role checks (`requireAuth`, `requireRole('ADMIN')`); public signup always creates FAN; admin provisioning only through the seed script with a non-hardcoded password.
- CORS: explicit origin allow-list with credentials; unknown origins are refused.
- Input validation with Zod on every request body/query; request size capped.
- Error responses never include internal details or stack traces.

## Phase 7 — Production readiness, observability and bonus features (implemented)

### Process roles and coordination

- **web** (Next.js): UI, PWA manifest + service worker, `/api/*` rewrite proxy. Stateless.
- **api** (`apps/server/src/server.ts`): REST + native WebSocket server. With `WORKERS_ENABLED=false` and `SIMULATOR_AUTOSTART=false` it runs no background jobs; scale it horizontally behind a load balancer.
- **worker** (`apps/server/src/worker.ts`, `npm run start:worker`): runs the shared `startBackgroundWorkers()` set (commentary outbox, innings-summary outbox, push-notification outbox, prediction reconciliation) and, when `SIMULATOR_AUTOSTART=true`, the simulator. Exposes `/health` on `WORKER_HEALTH_PORT`.
- Coordination mechanisms: the simulator is **single-leader** via a PostgreSQL session advisory lock (`SIMULATOR_LOCK_KEY`); outbox workers are **claim-safe** (conditional `UPDATE … WHERE status = 'PENDING'`), so every API instance or worker replica can run them without duplicate processing. Publish-after-commit and Redis Pub/Sub fan-out are unchanged, so every API instance receives every event.
- `WORKERS_ENABLED` defaults to `true`: a single-process deployment (local dev, simple hosts) runs everything in one API process; the separated layout is recommended for production (`docker-compose.prod.yml`).

### AI innings summary (`modules/ai-summary/`)

- When an innings completes inside the ball transaction, `enqueueInningsSummary` upserts one `InningsSummary` row (`PENDING`, unique `inningsId`). The innings transition itself is never delayed by AI.
- `buildInningsSummaryEvidence` computes every figure from persisted `Innings`/`Ball` rows: total/wickets/overs/run rate, ending reason, first-innings context and target, top batters and bowlers, boundary share, fall of wickets, over-by-over progression, best over, top partnership and dot balls.
- `processPendingSummaries` claims due jobs, calls `provider.generateInningsSummary` with the verified evidence JSON only, validates the output (`parseSummaryOutput`), stores `COMPLETED` once, publishes `{ type: "summary", matchId, summary }` on `krikbuzz:match:{id}:summary` and enqueues an opt-in `INNINGS_SUMMARY` push job. Failures retry with backoff and become `FAILED` after `SUMMARY_MAX_ATTEMPTS`; jobs stay `PENDING` when no provider is configured (never fabricated). `GET /api/matches/:id/summaries?cycle=` returns the current (or a historical) cycle's summaries plus `aiConfigured`.
- UI: `InningsSummariesPanel` on the Match Centre shows the AI narrative labelled **AI-generated**, with verified numerical statistics in a separate block; `FAILED` shows an honest unavailable state; the previous cycle's completed summaries are shown as the final result view.

### Push notifications (`modules/notifications/`)

- **Outbox in the transaction**: `processDelivery` enqueues `WICKET` / `BOUNDARY` / `OVER_COMPLETED` / `MATCH_COMPLETED` jobs; `scoreOverPredictions` enqueues a personal `PREDICTION_SCORED` job per fan; the summary worker enqueues `INNINGS_SUMMARY`. All use `dedupeKey` for idempotency and never throw into the business transaction.
- **Worker**: `processPendingNotifications` claims due jobs, resolves message text from persisted rows (ball, score after delivery, over total, cycle result, prediction verdict, summary text), selects eligible subscriptions (FAN, master switch on, event preference on, target user for personal events), sends via `web-push` (VAPID), removes 404/410 and repeatedly failing subscriptions, and retries transient failures with backoff. Push unconfigured → jobs `SKIPPED`. Push failures never affect scoring or ball delivery.
- **API**: `GET /api/push/config` (public key only), `POST /api/push/subscribe|unsubscribe|test`, `GET/PUT /api/push/preferences` (FAN only). Permission is requested only from an explicit click in the Profile UI.

### Observability (`lib/metrics.ts`, `middleware/metrics.ts`, `modules/metrics/`)

- A dependency-free Prometheus registry renders counters, gauges and histograms at `GET /api/metrics` (text exposition 0.0.4). Optional bearer `METRICS_TOKEN`; disable with `METRICS_ENABLED=false`.
- Instrumentation points: HTTP middleware (method, matched route pattern or `unmatched`, status class; latency histogram; 5xx counter), `BallFeedHub` (active connections, deliveries, delivery age histogram, replays, replayed balls, sequence gaps), `WebSocket` upgrade rejections, moderation (approve/reject/unavailable, rejected messages), chat approvals/rate-limits, prediction submissions/scoring, AI calls per operation/provider/outcome and latency, commentary/summary/notification job outcomes and backlog gauges (refreshed on scrape by `refreshOperationalGauges`), simulator/Redis/AI/push state gauges.
- Readiness (`/api/health/ready`) adds informational worker checks (`commentaryWorker`, `summaryWorker`, `notificationWorker`) that never degrade readiness.
- Logs: pino structured JSON (`LOG_LEVEL`), redaction of auth headers/cookies/password/token fields, request ids via pino-http (health checks excluded from access logs).

### Alerting rules (configurable — no vendor baked in)

Scrape `GET /api/metrics` (and probe `/api/health` + `/api/health/ready`). No
notifications are sent without configured credentials; wire these into your
monitoring provider (Prometheus Alertmanager, Grafana, Better Stack, etc.):

| Alert                          | Condition (example)                                                                                                                              | Severity                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| API unavailable                | `up == 0` or `/api/health` non-200 for 1 min                                                                                                     | Critical                      |
| PostgreSQL unavailable         | `/api/health/ready` status `down` / `checks.database != "ok"` for 1 min                                                                          | Critical                      |
| Redis unavailable              | `krikbuzz_redis_publisher_up == 0` or `krikbuzz_redis_subscriber_up == 0` for 2 min                                                              | Warning                       |
| Simulator stopped              | `krikbuzz_simulator_running == 0` (or `krikbuzz_simulator_paused == 1`) on the worker for 2 min                                                  | Warning                       |
| Commentary backlog             | `krikbuzz_commentary_jobs_pending > 200` for 10 min                                                                                              | Warning                       |
| Summary backlog                | `krikbuzz_innings_summary_jobs_pending > 50` for 10 min                                                                                          | Warning                       |
| Notification backlog           | `krikbuzz_notification_jobs_pending > 200` for 10 min                                                                                            | Warning                       |
| Repeated AI provider failures  | `increase(krikbuzz_ai_provider_failures_total[5m]) > 10`                                                                                         | Warning                       |
| AI provider down               | `increase(krikbuzz_ai_requests_total{outcome="error"}[5m]) > 5` and `== increase(...)`                                                           | Critical if chat/Ask affected |
| Abnormal WebSocket disconnects | `increase(krikbuzz_ws_disconnections_total[5m]) > 50` with low `krikbuzz_ws_connections_active`                                                  | Warning                       |
| Sequence gaps                  | `increase(krikbuzz_ws_sequence_gaps_total[5m]) > 0`                                                                                              | Warning                       |
| High HTTP error rate           | `sum(rate(krikbuzz_http_requests_total{status="5xx"}[5m])) / sum(rate(krikbuzz_http_requests_total[5m])) > 0.02`                                 | Critical                      |
| Excessive latency              | `histogram_quantile(0.95, sum(rate(krikbuzz_http_request_duration_seconds_bucket[5m])) by (le, route)) > 1` for 5 min                            | Warning                       |
| Ball delivery latency          | `histogram_quantile(0.95, sum(rate(krikbuzz_ball_delivery_latency_seconds_bucket[5m])) by (le)) > 1`                                             | Warning                       |
| Failed jobs                    | `increase(krikbuzz_commentary_jobs_total{outcome="failed"}[15m]) > 0` or `increase(krikbuzz_notification_jobs_total{outcome="failed"}[15m]) > 0` | Warning                       |

### PWA, Voice and Profile (frontend)

- PWA: `apps/web/public/manifest.webmanifest`, `public/sw.js` (navigations network-first with `/offline` fallback; static assets stale-while-revalidate; **`/api/*` never intercepted**; push + notificationclick handlers), `ServiceWorkerRegistrar` (production only), `PwaInstallPrompt` (Home, only when `beforeinstallprompt` fires, dismissal remembered), `ConnectivityBanner` + `/offline` page (cached scores are never presented as live).
- Voice: `hooks/use-voice.ts` wraps `SpeechRecognition`/`speechSynthesis`; transcripts submit through the same `POST /api/matches/:id/ask`; unsupported/denied states keep text input working; spoken answers are muted by default under reduced motion and can be toggled; nothing is recorded or stored.
- Profile: `/profile` (`features/profile/profile-view.tsx`) shows account info, name update (`PATCH /api/profile`), real stats and `NotificationPreferencesCard` (opt-in enable/disable, per-event toggles, test notification). The header bell links to notification preferences; signed-in users get a "Profile & alerts" sidebar entry.
