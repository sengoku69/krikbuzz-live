# CLAUDE.md — Krikbuzz Live

Guidance for working in this repository.

## What this is

Krikbuzz Live is a real-time cricket match centre (npm workspaces monorepo): Next.js frontend (`apps/web`), Express API (`apps/server`), shared packages (`packages/shared`, `packages/cricket-engine`), Prisma/PostgreSQL schema (`prisma`).

Phases 1–5 are complete (foundation/auth/UI, cricket engine + persistent simulator + ball history, native WebSocket + Redis Pub/Sub realtime with replay, over predictions + automatic scoring + leaderboard, fan chat + AI moderation + AI commentary + grounded Ask the Match). Phase 6 (product polish, responsiveness, accessibility, cross-feature e2e) is in progress; Phase 7 (deployment, CI, bonus features) is documented in `docs/PHASE_ROADMAP.md`. All routes are live — there are no `501` stubs; never fake data or AI output, and clearly label the `demo` match as simulated.

## Commands

- `npm run dev` — API (:4000) + web (:3000)
- `npm run build` / `npm run build:packages` / `npm run build:server` / `npm run build:web`
- `npm run lint`, `npm run format`, `npm run format:check`, `npm run typecheck`
- `npm test` (shared + engine unit + root contract/integration), `npm run test:contract`, `npm run test:integration`, `npm run test:e2e` (needs servers running)
- `npm run db:generate`, `npm run db:migrate`, `npm run db:deploy`, `npm run db:seed`
- `npm run redis:up` / `npm run redis:down` (local Redis), `npm run test:load` (50-client WS load test), `npm run doctor` (environment diagnostics)

## Conventions

- TypeScript everywhere; strict mode. Root `package.json` has `"type": "module"`.
- Shared types, Zod schemas and constants live in `packages/shared` (imported as `@krikbuzz/shared`). Build packages before server/web builds.
- Prisma 7: generated client is output to `apps/server/src/generated/prisma` (gitignored); always use `PrismaPg` adapter (`apps/server/src/lib/prisma.ts`). Prisma config lives in `prisma.config.ts`.
- Backend modules: `routes` (HTTP only) → `service` (business logic) → Prisma. Throw `AppError` subclasses from `apps/server/src/utils/errors.ts`; the global handler serialises `{ error: { code, message, details? } }`.
- Auth: `attachUser` accepts Bearer token or session cookie. Use `requireAuth` / `requireRole('ADMIN')` — never trust client-side role checks.
- Signup always creates `FAN`; admin accounts only via `prisma/seed.ts` with `ADMIN_PASSWORD` from env.
- Tests: contract tests in `tests/contract`, integration in `tests/integration`, browser smoke in `apps/web/e2e`. Test env is configured in `tests/support/setup-env.ts`; the test database is `krikbuzz_live_test` on `127.0.0.1:5433` in this local environment.
- Design tokens are locked in `apps/web/styles/globals.css` (`--background #080D18`, `--surface #111B2B`, `--accent #B9F36B`, `--live #FF4757`, `--info #54B8E8`, …). Use the Tailwind colour names (`bg-surface`, `text-accent`, `text-live`, …) — do not introduce competing colours or component libraries.
- Fixed assignment API contract (do not rename): `GET /api/health`, `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/matches`, `GET /api/matches/:id/balls?since=:seq`, WS `/ws?matchId=:id&since=:seq`, `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`, `POST /api/matches/:id/chat`, `POST /api/matches/:id/ask`, `POST /api/matches/:id/simulate`. See `docs/API.md`.
- Use native WebSockets (`ws`), never Socket.IO. Never simulate realtime with client timers; never fake data in place of persisted state.
- Realtime: `apps/server/src/websocket/` (`BallFeedHub` in `websocket.registry.ts`, `RedisBallEventBus` in `websocket.publisher.ts`, publish-after-commit via `ball-events.notifier.ts`). Only committed balls are broadcast; PostgreSQL is the source of truth for replay, gap recovery and reconciliation; Redis Pub/Sub channel is `krikbuzz:match:{matchId}:balls`. The WebSocket feed is read-only (admin actions stay on REST).
- Frontend realtime: `apps/web/services/realtime.ts` + `apps/web/hooks/use-live-match-socket.ts` (one shared socket per match, exponential backoff + jitter, `since`-based replay, duplicate suppression, gap detection → reconnect). The Match Centre must not poll for balls; it refreshes the REST match summary on each socket ball event.
- Prediction wire buckets are exactly `0-5`, `6-10`, `11+` (`ZERO_TO_FIVE`, `SIX_TO_TEN`, `ELEVEN_PLUS` in the DB); scoring 10 exact / 3 adjacent / 0 otherwise (`packages/shared/constants/predictions.ts`). Predictions live in `apps/server/src/modules/predictions/` and `leaderboard/`; submission and ball processing share the `Match` row lock; `delivery.service.ts` scores over predictions inside the ball transaction.
- AI (Phase 5): provider-independent `AIProvider` interface in `apps/server/src/modules/ai/` (adapters: gemini, groq, openrouter, bedrock; `mock` is dev/test-only and rejected in production). `AI_PROVIDER` empty disables AI features without stopping the app. Moderation and Ask fail closed (503); commentary is a durable per-ball outbox processed by a background worker with retries. Redis Lua sliding-window limits: chat 5/10s, ask 10/60s (`apps/server/src/lib/redis-commands.ts`). Realtime events: `ball`, `chat`, `commentary` (channels `krikbuzz:match:{id}:balls|chat|commentary`).
- Local dev/e2e with AI: run the API with `AI_PROVIDER=mock REDIS_URL=redis://127.0.0.1:6379 npm run dev:server` (see `docs/DEVELOPMENT.md`). No Docker on this machine: PostgreSQL 18 cluster on port 5433 (`.local/pgdata`), Redis via `npm run redis:up`.
- No secrets in the repo; configuration only through validated env (`apps/server/src/config/env.ts`).
