# Krikbuzz Live — Development Guide

This guide explains how to run, test and extend Krikbuzz Live locally.

## Prerequisites

- **Node.js** 22.12+ (or 24+)
- **npm** 10+
- **PostgreSQL** 16+ (Docker Compose is the recommended way; a native install works too)
- **Redis** 7+ (required for realtime fan-out and multi-instance support from Phase 3; the API still boots and recovers from PostgreSQL if Redis is down)
- **Docker** (optional if you have local PostgreSQL/Redis)

## Quick start

```bash
# 1. Install dependencies (npm workspaces)
npm install

# 2. Create your environment file
cp .env.example .env
# edit .env — set POSTGRES_PASSWORD, DATABASE_URL, JWT_SECRET

# 3. Start PostgreSQL + Redis
npm run docker:up          # or: npm run redis:up (local/portable Redis) + your PostgreSQL

# 4. Generate the Prisma client and apply migrations
npm run db:generate
npm run db:migrate

# 5. (Optional) Provision an admin and seed demo reference data
#    Set ADMIN_PASSWORD in .env first; never commit a real password.
npm run db:seed

# 6. Start API (port 4000) and web app (port 3000)
npm run dev
```

Open http://localhost:3000.

## Environment variables

All configuration lives in the root `.env` (see `.env.example` for the full list):

| Variable                                                                                         | Purpose                                                                                                                                       |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                   | PostgreSQL connection string used by Prisma and the API                                                                                       |
| `JWT_SECRET`                                                                                     | ≥ 32 character secret for signing access tokens                                                                                               |
| `JWT_EXPIRES_IN`                                                                                 | Token lifetime, e.g. `7d`                                                                                                                     |
| `AUTH_COOKIE_NAME`                                                                               | HttpOnly session cookie name                                                                                                                  |
| `AUTH_COOKIE_SECURE`                                                                             | `true` only behind HTTPS in production                                                                                                        |
| `CORS_ORIGINS`                                                                                   | Comma-separated browser origins allowed with credentials                                                                                      |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD`                                                                 | Admin provisioning during `npm run db:seed`                                                                                                   |
| `BACKEND_URL`                                                                                    | Where the Next.js `/api` proxy forwards requests                                                                                              |
| `AI_PROVIDER` / `AI_API_KEY` / `AI_MODEL`                                                        | Optional AI provider: `gemini`, `groq`, `openrouter`, `bedrock`, or dev/test-only `mock` (rejected in production). Empty disables AI features |
| `AI_BASE_URL` / `AI_TIMEOUT_MS` / `AI_MAX_RETRIES`                                               | Optional endpoint override (OpenAI-compatible / Gemini), per-attempt timeout (default 8000 ms) and attempts (default 2)                       |
| `AI_REGION` / `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` / `AWS_REGION` | Bedrock settings (region falls back to `AWS_REGION`, then `us-east-1`)                                                                        |
| `COMMENTARY_WORKER_INTERVAL_MS` / `COMMENTARY_MAX_ATTEMPTS`                                      | Commentary outbox poll interval (default 700 ms) and attempts before `FAILED` (default 4)                                                     |
| `PREDICTION_RECONCILE_INTERVAL_MS`                                                               | Safety-net interval for pending prediction reconciliation (default 15000 ms)                                                                  |
| `SIMULATION_INTERVAL_MS`                                                                         | Interval between simulated balls (Phase 2)                                                                                                    |

The server validates the environment at boot with Zod and refuses to start with a readable error if something is missing.

## Scripts

| Command                               | Description                                         |
| ------------------------------------- | --------------------------------------------------- |
| `npm run dev`                         | Run API + web app together                          |
| `npm run build`                       | Build shared packages, server and web app           |
| `npm run lint` / `lint:fix`           | ESLint across the monorepo                          |
| `npm run format` / `format:check`     | Prettier                                            |
| `npm run typecheck`                   | TypeScript across every workspace                   |
| `npm test`                            | Unit + contract tests for all workspaces            |
| `npm run test:contract`               | API contract tests (Supertest)                      |
| `npm run test:integration`            | Database integration tests                          |
| `npm run test:e2e`                    | Playwright browser tests (needs running app)        |
| `npm run db:generate`                 | Regenerate Prisma Client                            |
| `npm run db:migrate`                  | Create/apply development migrations                 |
| `npm run db:deploy`                   | Apply committed migrations (production/CI)          |
| `npm run db:seed`                     | Seed reference data and provision admin             |
| `npm run docker:up` / `docker:down`   | Start/stop PostgreSQL + Redis                       |
| `npm run test:load` / `test:load:api` | 50-client WebSocket load test / HTTP API load test  |
| `npm run push:keys`                   | Generate Web Push VAPID keys                        |
| `npm run db:backup` / `db:restore`    | Logical PostgreSQL backup / isolated restore        |
| `npm run start:worker` / `dev:worker` | Standalone background worker (outboxes + simulator) |

## Realtime and Redis

- The API server attaches a native WebSocket server to the same HTTP listener at `/ws?matchId=:id&since=:seq`. Open `ws://localhost:4000/ws?matchId=demo&since=0` or use the Live Match Centre in the browser.
- `npm run redis:up` starts a local Redis. It looks for `REDIS_SERVER_BIN`, then `redis-server` on `PATH`, then a portable build under `.local/redis/` (for example `Redis-8.12.2-Windows-x64-msys2` from https://github.com/redis-windows/redis-windows/releases). `npm run redis:down` stops it. Docker Compose also includes Redis (`npm run docker:up`).
- If Redis is unreachable the API still starts, the simulator keeps persisting, readiness reports `degraded`, and clients recover missed balls from PostgreSQL via replay/reconciliation.
- `GET /api/health/ready` shows database, Redis publisher/subscriber, WebSocket and simulator state plus connected-client counts.
- Run two instances against the same database and Redis (for example `PORT=4000` and `PORT=4001` with `SIMULATOR_AUTOSTART=false` on the second). Only one instance holds the simulator advisory lock; clients on either instance receive every ball through Redis.

### 50-client load test

```bash
# with the API running (and Redis + simulator)
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... npm run test:load
# optional: CLIENTS=50 BALLS=10 API_URL=http://localhost:4000 WS_URL=ws://localhost:4000
```

The script connects 50 native WebSocket clients at the current sequence, triggers persisted deliveries through the admin `step` action, and reports connection success, missing/duplicate/out-of-order counts and latency (avg/p50/p95/p99/max). It exits non-zero if any client misses a ball or max latency exceeds 1 second.

## Diagnostics

```bash
npm run doctor
```

Reports Node/npm versions, environment variable presence (never values), PostgreSQL connectivity and database name, Prisma availability, Redis reachability, and port availability.

## AI features locally and in e2e

The API boots and serves every feature without AI credentials; only the AI-backed paths degrade (chat posting returns `503 MODERATION_UNAVAILABLE`, Ask returns `503 AI_UNAVAILABLE`, commentary jobs retry and end as `FAILED` — surfaced in the admin dashboard).

For local development and Playwright e2e runs, start the API with the deterministic mock adapter (development/test only — the factory refuses `mock` when `NODE_ENV=production`):

```bash
# PowerShell / bash
AI_PROVIDER=mock REDIS_URL=redis://127.0.0.1:6379 npm run dev:server
```

The mock performs rule-based moderation (blocks abuse/insults), templated ball commentary and evidence-lookup answers — it never calls an external service. For a real provider set e.g. `AI_PROVIDER=gemini` + `AI_API_KEY=...` (or `groq` / `openrouter` / `bedrock`). The admin dashboard shows which provider and model are active.

## Phase 7 features locally

### Background workers and process roles

By default the API process runs the background workers (`WORKERS_ENABLED=true`):
AI commentary outbox, AI innings-summary outbox, push-notification outbox and
prediction reconciliation, plus the simulator unless `SIMULATOR_AUTOSTART=false`.
To mirror production locally, run the API without workers and start the worker
separately:

```bash
WORKERS_ENABLED=false SIMULATOR_AUTOSTART=false npm run dev:server
SIMULATOR_AUTOSTART=true npm run dev:worker      # health on WORKER_HEALTH_PORT (4100)
```

### Web Push notifications

```bash
npm run push:keys     # prints PUSH_VAPID_PUBLIC_KEY / PUSH_VAPID_PRIVATE_KEY
# add both to .env (never commit the private key), then restart the API
```

Push requires HTTPS in the browser (or `http://localhost` during development).
Open **Profile & alerts** (`/profile#notifications`), click **Enable on this
device**, and use **Send test notification**. Without VAPID keys the UI says
push is not configured and notification jobs are marked `SKIPPED`.

### Observability

- `GET /api/metrics` — Prometheus text exposition (set `METRICS_TOKEN` to require
  `Authorization: Bearer <token>`; `METRICS_ENABLED=false` disables it).
- `GET /api/health/ready` — dependency checks plus informational worker status.
- `npm run test:load` (50-client WebSocket latency) and `npm run test:load:api`
  (HTTP API latency, bounded to stay within the per-IP rate limit).

### Backups and restore drill

```bash
npm run db:backup -- --out backups/dev.dump
# create an EMPTY isolated database first, then restore into it:
npm run db:restore -- backups/dev.dump --target-db krikbuzz_live_restore
DATABASE_URL="postgresql://.../krikbuzz_live_restore" npx prisma migrate status
```

The restore script refuses to target the database in `DATABASE_URL` unless
`--allow-target-db` is passed. See `docs/DISASTER_RECOVERY.md` for the full
procedure and the executed drill results.

### Containers (requires Docker)

```bash
docker build -f Dockerfile . -t krikbuzz-live-api
docker build -f Dockerfile.web . -t krikbuzz-live-web
docker compose -f docker-compose.prod.yml up --build -d
```

Docker is not installed on the development machine used for Phases 1–7, so
these commands were reviewed but not executed here (see `docs/DEPLOYMENT.md`).

## Testing

The server tests use a dedicated test database (`krikbuzz_live_test`) so they never touch development data.

```bash
# create the test database once (with Docker running)
docker compose exec postgres createdb -U krikbuzz krikbuzz_live_test

# apply migrations to the test database
$env:DATABASE_URL="postgresql://krikbuzz:<password>@localhost:5432/krikbuzz_live_test?schema=public"
npm run db:deploy

# run the tests
npm test
```

Contract tests live in `tests/contract` and verify the exact API shapes from `docs/API.md` (health, signup, login, JWT, role enforcement, validation, ball history, simulate authorization). Integration tests live in `tests/integration` (database constraints, delivery transactions, simulator lifecycle, WebSocket replay/gap/duplicate/50-client load, Redis recovery, two-instance fan-out, prediction concurrency/scoring/leaderboard, commentary outbox retries/exhaustion, Redis-distributed chat limits and chat/commentary event broadcast). Unit tests live in `tests/unit` (WebSocket protocol and upgrade validation, AI output parsers/retries/mock grounding). Real Redis is used for the realtime integration tests (`REDIS_URL`, default `redis://127.0.0.1:6379`).

## Browser e2e, visual regression and screenshots

`apps/web/e2e` contains Playwright specs: `smoke`, `live-match`, `realtime`, `predictions`, `phase5`, `phase7` (profile, notification preferences, PWA, voice Ask, innings summary panel, mobile), `workflows` (cross-feature workflows A–F with isolated per-run data; Workflow F provisions a throwaway admin via `npm run db:seed` with a random password) and `visual` (screenshot baselines in `e2e/visual.spec.ts-snapshots/`).

```bash
# servers running; API started with AI_PROVIDER=mock REDIS_URL=redis://127.0.0.1:6379
npm run test:e2e
# refresh visual baselines after an intentional UI change
cd apps/web && npx playwright test e2e/visual.spec.ts --update-snapshots
```

Visual-regression baselines are **platform-specific**: the committed files carry a
`-win32` suffix (captured on Windows). On Linux CI the visual spec still renders
and asserts every screen, but pixel comparison is skipped
(`npm run test:e2e -- --ignore-snapshots`). To add Linux baselines, run
`--update-snapshots` on a Linux machine and commit the `-linux` files.

Responsive QA screenshots (all pages × six viewports) live in the gitignored `artifacts/screenshots/phase6/` directory.

## Repository layout

```
apps/server     Express + TypeScript API (modular: config, middleware, modules, lib, utils)
apps/web        Next.js App Router frontend (features, components, services, hooks)
packages/shared Shared types, Zod schemas, constants and prediction scoring helpers
packages/cricket-engine Pure cricket rules (delivery transitions, run rates)
prisma          Schema, migrations and seed
docs            Architecture, API, data model, roadmap
tests           Cross-workspace contract and integration tests
```

## Troubleshooting

- **`Invalid environment configuration`** — check `.env` against `.env.example`; `JWT_SECRET` must be ≥ 32 characters.
- **Port 5432 already in use** — change `POSTGRES_PORT` and update `DATABASE_URL` to match.
- **Prisma client out of date** — run `npm run db:generate` after pulling schema changes.
