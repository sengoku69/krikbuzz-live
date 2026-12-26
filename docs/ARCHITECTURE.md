# Krikbuzz Live — Architecture

## Overview

Krikbuzz Live is a real-time cricket match centre built as an npm-workspaces monorepo:

```
apps/web (Next.js App Router)  ──/api proxy──▶  apps/server (Express + ws)  ──▶  PostgreSQL (Prisma)
        │                                                │
        └────────────── shared types/schemas ◀───────────┘
                                                         └──▶ Redis Pub/Sub (Phase 3)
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
│   ├── matches/        public list/detail + future-phase route stubs
│   └── admin/          ADMIN-only overview
├── lib/                prisma.ts (singleton with PrismaPg adapter)
└── utils/              errors.ts (AppError hierarchy), http.ts (parseOrThrow, asyncHandler)
```

- **Error taxonomy** — every error is an `AppError` subclass serialised to `{ error: { code, message, details? } }`. Unknown errors become a generic 500 without leaking stack traces.
- **Validation at boundaries** — Zod schemas in `@krikbuzz/shared/schemas` are shared by client forms and server handlers (`parseOrThrow`).
- **Auth** — bcryptjs (cost 12) for hashing; JWT HS256 with issuer/audience and configurable expiry. `attachUser` accepts either `Authorization: Bearer <token>` (API clients, evaluator tests) or the HttpOnly session cookie (browser). `requireAuth` / `requireRole('ADMIN')` enforce access server-side; role checks in the UI are cosmetic only.
- **Signup hardening** — the role is hard-coded to `FAN`; any `role` in the request body is ignored by the Zod object schema (unknown keys are stripped). Admin accounts are provisioned only by `npm run db:seed` with `ADMIN_PASSWORD` from the environment.
- **Security middleware** — Helmet, explicit CORS allow-list with credentials, 100 KB JSON limit, 600 req/min API limiter, 60 req/15 min auth limiter, pino redaction of authorization/cookie/password/token fields.
- **Rate limiting** — in-memory in Phase 1; Redis-backed limits are introduced with the Redis client in Phase 3 so limits hold across horizontally scaled instances.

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

- **Pub/Sub** for ball fan-out across instances (Phase 3).
- **Rate limiting** for chat (5 messages / 10 s) and other hot endpoints once the Redis client lands (Phase 3/5).
- Phase 1 keeps `REDIS_URL` in configuration and compiles the `redis` client dependency, but no runtime connection is opened yet — the admin overview honestly reports WebSocket/Redis as not yet enabled.

## AI provider abstraction (Phase 5)

- `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` are configuration-only in Phase 1.
- The future `modules/ai` adapters implement a single interface (`generateCommentary(ballContext)`, `answerQuestion(matchContext, question)`), with adapters for Gemini, Groq, OpenRouter and Bedrock behind a factory keyed by `AI_PROVIDER`.
- Commentary is generated only from persisted ball data; failures fall back to a deterministic template (`CommentaryProvider.TEMPLATE`) and never block ball delivery.
- Ask the Match answers only from persisted facts and returns `grounded: false` with a refusal when the stored data cannot answer.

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
