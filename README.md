# Krikbuzz Live

**Real-time cricket match centre for Indian cricket fans** — live scores, ball-by-ball updates, over predictions, a prediction leaderboard, fan chat, AI commentary and an AI "Ask the Match" assistant.

> **Status: Phases 1–7 complete.** Implemented, tested and verified locally: foundation/auth/UI system (Phase 1), cricket engine + transactional ball processing + always-running persistent `demo` match + ball-history API (Phase 2), native WebSocket realtime feed at `/ws` with Redis Pub/Sub fan-out, reconnection and missed-ball replay (Phase 3), over predictions with locking, automatic scoring and a database-derived leaderboard (Phase 4), realtime fan chat with AI moderation, per-ball AI commentary and the grounded Ask the Match assistant (Phase 5), product polish — cross-feature workflows A–F, responsive QA at six viewports, accessibility, visual regression baselines and security/dependency review (Phase 6), and production readiness — Dockerfiles + production compose, CI/release workflows, Prometheus metrics and readiness diagnostics, security review, backup/restore drill, PWA with offline fallback, opt-in Web Push notifications, Voice Ask the Match, durable AI innings summaries and a profile/account page (Phase 7). Every feature operates against real backend data; there are no 501 stubs or fake values in the product. Public deployment and container image builds were **not** executed in this environment (no Docker, no hosting credentials) — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#8-verification-limitations-honest-status) and [docs/FINAL_EVALUATION.md](docs/FINAL_EVALUATION.md).

## Features

- **Authentication** — signup, login, logout, `/api/auth/me`; bcrypt password hashing; JWT Bearer tokens for API clients and HttpOnly `SameSite` session cookies for the browser; server-side FAN/ADMIN role enforcement; admin provisioning through the seed script only.
- **Matches API** — public list and detail endpoints with teams, status and scoreboard fields.
- **Premium broadcast UI** — dark stadium-inspired design system with a fixed desktop sidebar, mobile bottom navigation, match cards, live match centre shell, predictions, leaderboard, fan chat, Ask the Match and an admin dashboard.
- **Database foundation** — normalised PostgreSQL schema (users, teams, players, matches, innings, balls, predictions, chat messages, commentary) with migrations, indexes and unique constraints for every assignment rule.
- **Cricket engine package** — pure, tested rules for legal balls, wides/no-balls, extras, wickets, over transitions and run rates.
- **Always-running demo match** — ID `demo`, at least one persisted delivery every 3 seconds, continuous innings/cycle loop, PostgreSQL advisory lock for a single worker across instances.
- **Realtime** — native WebSocket ball feed with `{ type: "ball", seq, ball }` events, Redis Pub/Sub fan-out across instances, missed-ball replay on reconnect, sequence gap recovery from PostgreSQL, duplicate suppression, heartbeats, and LIVE / SYNCING / RECONNECTING / DEGRADED / DISCONNECTED status in the UI.
- **Over predictions & leaderboard** — next-unstarted-over predictions in buckets `0-5` / `6-10` / `11+`, one per fan per innings per over, server-side locking via the shared `Match` row lock, automatic idempotent scoring (10 exact / 3 adjacent / 0 otherwise, extras included), prediction history/statistics and a ranked leaderboard with competition ranking and tie-breakers.
- **Fan chat** — Redis-distributed 5 messages / 10 s rate limit, fail-closed AI moderation (abusive content → HTTP 422, provider outage → 503), approved-only cursor-paginated history, live broadcast over the shared WebSocket.
- **AI commentary** — one durable outbox record per ball, generated asynchronously by a retrying background worker (Gemini / Groq / OpenRouter / Bedrock adapters, plus a dev/test-only deterministic mock), pushed over the WebSocket and shown in the ball timeline with pending / completed / failed states.
- **Ask the Match** — grounded strictly in persisted match evidence with source citations, an exact insufficient-information response, prompt-injection resistance and a 10 questions/min Redis rate limit.
- **Admin dashboard** — real simulator controls (pause / resume / step), persisted match/cycle state, realtime + Redis health, commentary outbox health and AI provider status.
- **PWA** — web app manifest, generated brand icons (192/512/maskable/apple-touch), service worker with an honest offline fallback page (`/offline`), install prompt on Home and an offline connectivity banner. API responses are never cached and cached scores are never shown as live; the app reconnects, replays missed balls and refreshes state when connectivity returns.
- **Push notifications (opt-in)** — browser Web Push (VAPID) for wickets, boundaries, over completion, match completion, personal prediction results and AI innings summaries. Per-fan preferences, device subscription management, a durable notification outbox created inside the ball/scoring transaction and dispatched asynchronously by a worker (retries, expired-subscription cleanup). Permission is only requested from an explicit click on the Profile page.
- **Voice Ask the Match** — optional browser speech-to-text and spoken answers on top of the existing grounded `/ask` endpoint (same API, same grounding). Start/stop listening, live transcript, microphone-denied and unsupported-browser messages; text input always remains available. Nothing is recorded or stored.
- **AI innings summaries** — a durable per-innings outbox row is created when an innings completes; a background worker narrates only verified evidence (score, overs, top batters/bowlers, boundary share, over progression, fall of wickets, partnerships, chase context) with strict output validation. Shown on the Match Centre clearly labelled **AI-generated**, with verified numerical statistics displayed separately, a realtime `summary` WebSocket event, an opt-in push notification and an honest unavailable state.
- **Profile & account** — `/profile` shows account information, a display-name update (refreshes the session), real activity statistics and notification preferences.
- **Observability** — Prometheus metrics at `GET /api/metrics` (HTTP count/latency/errors, WebSocket connections/replays/gaps/deliveries, ball delivery latency, simulator/Redis/AI/push state, outbox backlogs, moderation volume, prediction submissions/scoring, AI latency/failures), readiness with worker status, structured JSON logs with redaction and documented alerting rules.
- **Production deployment** — multi-stage non-root `Dockerfile` (API, standalone worker, migrate/seed roles) and `Dockerfile.web` (Next.js standalone), `docker-compose.prod.yml` with separated roles, environment validation, standalone worker process, backup/restore scripts and an executed recovery drill.
- **CI/CD** — GitHub Actions `ci.yml` (typecheck, lint, format, unit/contract/integration with PostgreSQL 18 + Redis 8, builds, audit, Playwright e2e) and `release.yml` (verify, publish container images to GHCR, build artifacts, manual protected deployment).
- **Security** — Helmet, CORS allow-list, rate limiting (in-memory API/auth limits + Redis sliding-window limits for chat/ask/predictions), Zod validation at every boundary, WS origin allow-list, HttpOnly session cookies, fail-closed moderation/AI, pino log redaction, no secrets in the repo.

## Screenshots

Local QA screenshots are captured into the gitignored `artifacts/screenshots/`
directory (they are not committed to keep the repository light):

- `artifacts/screenshots/phase6/` — every route at 1440×900, 1920×1080,
  1366×768, 768×1024, 390×844 and 360×800 with the responsive audit report
  (`report.json`).
- `artifacts/screenshots/p2-*.png` — earlier desktop captures of the core pages.

To regenerate: run the app (API with `AI_PROVIDER=mock`, web `next start`) and
execute `apps/web/e2e/visual.spec.ts` / the Playwright suites. Visual regression
baselines for static screens are committed in
`apps/web/e2e/visual.spec.ts-snapshots/`.

## Technology stack

| Area                  | Stack                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend              | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn-style primitives (Radix), Lucide React, Framer Motion, React Hook Form, Zod, TanStack Query, Sonner |
| Backend               | Node.js 22+, Express 5, TypeScript, Zod, Helmet, express-rate-limit, pino, jsonwebtoken, bcryptjs                                                                         |
| Database              | PostgreSQL 18, Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`)                                                                                                |
| Realtime (Phases 2–3) | Native `ws` WebSocket (not Socket.IO), Redis Pub/Sub                                                                                                                      |
| Testing               | Vitest, Supertest, Playwright                                                                                                                                             |
| Tooling               | npm workspaces, ESLint 10, Prettier 3, tsx, tsup, Docker Compose                                                                                                          |

## Architecture overview

```
apps/web      Next.js App Router frontend (features/, components/, services/, hooks/)
apps/server   Express API (config/, middleware/, modules/, lib/, utils/)
packages/shared          Shared types, Zod schemas, constants, prediction scoring
packages/cricket-engine  Pure cricket rules
prisma        Schema, migrations, seed
tests         Contract (Supertest) and integration (database) tests
docs          ARCHITECTURE, API, DATA_MODEL, DEVELOPMENT, PHASE_ROADMAP
```

The browser calls same-origin `/api/*`, which Next.js proxies to the Express server. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

## Prerequisites

- Node.js **22.12+** and npm 10+
- PostgreSQL 16+ (Docker Compose provided)
- Redis 7+ (optional in Phase 1; required from Phase 3)
- Docker (optional if you run PostgreSQL/Redis locally)

## Installation

```bash
npm install
cp .env.example .env    # then edit secrets and connection strings
```

## Environment configuration

Copy `.env.example` to `.env` and set at least:

| Variable                                  | Description                                                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                            | PostgreSQL connection string (keep in sync with `POSTGRES_*`)                                                                                          |
| `JWT_SECRET`                              | Random secret, **at least 32 characters** (`openssl rand -base64 48`)                                                                                  |
| `CORS_ORIGINS`                            | Browser origins allowed with credentials, e.g. `http://localhost:3000`                                                                                 |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD`          | Used by `npm run db:seed` to provision an admin. Leave password empty to skip                                                                          |
| `BACKEND_URL`                             | Target of the Next.js `/api` proxy (default `http://localhost:4000`)                                                                                   |
| `AI_PROVIDER` / `AI_API_KEY` / `AI_MODEL` | Optional AI provider (`gemini`, `groq`, `openrouter`, `bedrock`, or dev/test-only `mock`). Leave empty to disable AI features without stopping the app |
| `REDIS_URL`                               | Redis connection for WebSocket Pub/Sub and distributed chat/ask/prediction rate limits                                                                 |

The server validates all variables at startup and fails with a readable message if any are missing.

## Docker

```bash
npm run docker:up      # starts PostgreSQL 18 + Redis 8 with persistent volumes and health checks
npm run docker:down    # stops them (volumes are kept)
npm run docker:logs    # follow logs
```

Credentials are read from `.env` (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, ports).

## Database

```bash
npm run db:generate    # generate Prisma Client into apps/server/src/generated/prisma
npm run db:migrate     # create/apply development migrations
npm run db:deploy      # apply committed migrations (CI/production)
npm run db:seed        # seed demo teams + demo match shell; provision admin if ADMIN_PASSWORD is set
npm run db:studio      # Prisma Studio
```

## Development commands

| Command                                   | Description                                                    |
| ----------------------------------------- | -------------------------------------------------------------- |
| `npm run dev`                             | Start API (`:4000`) and web (`:3000`) together                 |
| `npm run dev:server` / `npm run dev:web`  | Start one side only                                            |
| `npm run build`                           | Build shared packages, server and web                          |
| `npm run lint` / `npm run lint:fix`       | ESLint                                                         |
| `npm run format` / `npm run format:check` | Prettier                                                       |
| `npm run typecheck`                       | TypeScript across all workspaces                               |
| `npm test`                                | Shared + engine unit tests and root contract/integration tests |
| `npm run test:contract`                   | API contract tests (Supertest)                                 |
| `npm run test:integration`                | Database integration tests                                     |
| `npm run test:e2e`                        | Playwright browser flows + visual regression (servers running) |
| `npm run docker:up` / `docker:down`       | Start/stop PostgreSQL + Redis                                  |

## API overview

| Method | Path                                | Phase | Status                                        |
| ------ | ----------------------------------- | ----- | --------------------------------------------- |
| GET    | `/api/health`                       | 1     | Implemented — returns `{ "status": "ok" }`    |
| POST   | `/api/auth/signup`                  | 1     | Implemented                                   |
| POST   | `/api/auth/login`                   | 1     | Implemented                                   |
| POST   | `/api/auth/logout`                  | 1     | Implemented                                   |
| GET    | `/api/auth/me`                      | 1     | Implemented                                   |
| GET    | `/api/matches`                      | 1     | Implemented                                   |
| GET    | `/api/matches/:id`                  | 1     | Implemented                                   |
| GET    | `/api/admin/overview`               | 1     | Implemented (ADMIN only)                      |
| GET    | `/api/matches/:id/balls?since=:seq` | 2     | Implemented                                   |
| WS     | `/ws?matchId=:id&since=:seq`        | 3     | Implemented                                   |
| POST   | `/api/matches/:id/predictions`      | 4     | Implemented (FAN only)                        |
| GET    | `/api/matches/:id/predictions`      | 4     | Implemented                                   |
| GET    | `/api/matches/:id/leaderboard`      | 4     | Implemented                                   |
| POST   | `/api/matches/:id/chat`             | 5     | Implemented (FAN only)                        |
| GET    | `/api/matches/:id/chat`             | 5     | Implemented                                   |
| POST   | `/api/matches/:id/ask`              | 5     | Implemented (FAN only)                        |
| GET    | `/api/matches/:id/commentary`       | 5     | Implemented                                   |
| POST   | `/api/matches/:id/simulate`         | 2     | Implemented (ADMIN only)                      |
| GET    | `/api/matches/:id/commentary`       | 5     | Implemented                                   |
| GET    | `/api/matches/:id/summaries`        | 7     | Implemented                                   |
| GET    | `/api/profile`                      | 7     | Implemented (authenticated)                   |
| PATCH  | `/api/profile`                      | 7     | Implemented (authenticated)                   |
| GET    | `/api/push/config`                  | 7     | Implemented (public key only)                 |
| POST   | `/api/push/subscribe`               | 7     | Implemented (FAN only)                        |
| POST   | `/api/push/unsubscribe`             | 7     | Implemented (FAN only)                        |
| GET    | `/api/push/preferences`             | 7     | Implemented (FAN only)                        |
| PUT    | `/api/push/preferences`             | 7     | Implemented (FAN only)                        |
| POST   | `/api/push/test`                    | 7     | Implemented (FAN only)                        |
| GET    | `/api/metrics`                      | 7     | Implemented (Prometheus text; optional token) |

Full request/response contracts and error shapes are documented in [docs/API.md](docs/API.md).

## Testing

```bash
# create and migrate a dedicated test database once
docker compose exec postgres createdb -U krikbuzz krikbuzz_live_test
$env:DATABASE_URL="postgresql://krikbuzz:<password>@localhost:5432/krikbuzz_live_test?schema=public"
npm run db:deploy

npm test                     # unit + contract + integration
npm run test:e2e             # with API + web running (start the API with AI_PROVIDER=mock for chat/ask/commentary flows)
```

For the browser suites the API must run with the deterministic mock AI adapter (`AI_PROVIDER=mock REDIS_URL=redis://127.0.0.1:6379 npm run dev:server`; see `docs/DEVELOPMENT.md`). The admin workflow provisions a throwaway ADMIN through `npm run db:seed` with a random per-run password (no credentials are stored in the repo).

Test suites:

- `packages/shared/tests` — prediction scoring and auth schema validation.
- `packages/cricket-engine/tests` — delivery transitions, extras, wickets, over completion, run rates.
- `tests/contract` — health, signup, duplicate email, login, invalid password, JWT, expired/forged tokens, cookie session, FAN/ADMIN enforcement, validation.
- `tests/integration` — unique constraints, cascade behaviour, prediction uniqueness, seed provisioning.
- `tests/unit` — WebSocket protocol/hub, AI parsers/retries/mock grounding, Prometheus metrics registry, push config, summary parser/event validation (`phase7.unit.test.ts`, `metrics.unit.test.ts`).
- `tests/integration/phase7.integration.test.ts` — push subscription/preferences API, profile API, notification outbox (preferences, expired subscriptions, retries, prediction-result push), AI innings summary outbox (idempotent creation, generation, retries, unavailable state), metrics endpoint and worker readiness.
- `apps/web/e2e` — Playwright browser flows: `smoke`, `live-match`, `realtime`, `predictions`, `phase5` (chat/moderation/rate-limit/commentary/Ask), `phase7` (profile, notification preferences, PWA manifest/offline/service worker, voice Ask, AI innings summary panel, mobile), `workflows` (cross-feature workflows A–F) and `visual` (screenshot baselines for static screens). Refresh visual baselines with `npx playwright test e2e/visual.spec.ts --update-snapshots` from `apps/web`.
- `artifacts/screenshots/phase6/` — local QA screenshots of every page at 1440×900, 1920×1080, 1366×768, 768×1024, 390×844 and 360×800 (gitignored).

## Deployment

Full production architecture, hosting comparison/recommendation, container
images, compose stack, CI/CD, environment configuration and verification steps
are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

```bash
# Production-style stack (requires Docker on the host)
cp .env.example .env    # set POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGINS, AUTH_COOKIE_SECURE=true, AI_*, PUSH_VAPID_*
docker compose -f docker-compose.prod.yml up --build -d

# Roles (one API image):
#   API     node apps/server/dist/server.js   WORKERS_ENABLED=false SIMULATOR_AUTOSTART=false
#   WORKER  node apps/server/dist/worker.js   WORKERS_ENABLED=true  SIMULATOR_AUTOSTART=true
#   MIGRATE node node_modules/prisma/build/index.js migrate deploy
#   SEED    node apps/server/dist/seed.mjs    (optional; ADMIN_PASSWORD provisions an admin)

# Secrets
openssl rand -base64 48     # JWT_SECRET
npm run push:keys           # PUSH_VAPID_PUBLIC_KEY / PUSH_VAPID_PRIVATE_KEY

# Operations
npm run test:load           # 50-client WebSocket load test
npm run test:load:api       # HTTP API load test (rate-limit aware)
npm run db:backup -- --out backups/prod.dump
npm run db:restore -- backups/prod.dump --target-db krikbuzz_live_restore
```

**Not executed here (honest status):** Docker is not installed on the build
machine and no hosting account or domain was created, so image builds, managed
PostgreSQL/Redis provisioning and public deployment are prepared but unverified;
the same build commands and processes were verified natively. See
[docs/DEPLOYMENT.md §8](docs/DEPLOYMENT.md#8-verification-limitations-honest-status).

## Known limitations

- **Public deployment / container builds** were not executed in this environment (no Docker, no hosting credentials). Dockerfiles and compose files are provided and reviewed.
- **AI features** need a provider (`AI_PROVIDER` + key); with none configured, chat posting returns `503 MODERATION_UNAVAILABLE`, Ask returns `503 AI_UNAVAILABLE`, and commentary/summary jobs stay `PENDING`. The deterministic `mock` adapter is for local dev/tests only and is rejected in production.
- **Push notifications** need VAPID keys (`npm run push:keys`); without them push is disabled and notification jobs are `SKIPPED`. Browsers that do not support Web Push are told so honestly.
- **Voice Ask** relies on browser Web Speech APIs (Chrome/Edge/Safari); unsupported browsers keep text input.
- **JWT logout** clears the cookie; stateless tokens remain valid until expiry (use a short `JWT_EXPIRES_IN` in production).
- **Per-IP API/auth rate limiters** are in-memory per instance; business limits (chat/ask/predictions) are Redis-distributed.
- **Chat history paging** on the dedicated `/chat` page loads the latest page; older pages are available through the API cursor (`before=`).
- The demo match is simulated and always labelled as such.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design and decisions
- [docs/API.md](docs/API.md) — endpoint contracts
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md) — entities and constraints
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — local development guide
- [docs/PHASE_ROADMAP.md](docs/PHASE_ROADMAP.md) — implementation phases
- [CLAUDE.md](CLAUDE.md) — guidance for AI-assisted development in this repo
- [docs/HANDOFF.md](docs/HANDOFF.md) — engineering handoff for Phases 4–6
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — production architecture, hosting comparison, containers, CI/CD, verification
- [docs/PRODUCTION_RUNBOOK.md](docs/PRODUCTION_RUNBOOK.md) — Railway provisioning, environment checklist, migrations, smoke tests, backups, rollback and incident response
- [.env.production.example](.env.production.example) — production environment variable template (placeholders only)
- [docs/SECURITY.md](docs/SECURITY.md) — security review and findings
- [docs/DISASTER_RECOVERY.md](docs/DISASTER_RECOVERY.md) — backups, restore procedures, restart order, recovery drill results
- [docs/FINAL_EVALUATION.md](docs/FINAL_EVALUATION.md) — assignment compliance matrix with evidence and limitations
- [docs/GIT_WORKFLOW.md](docs/GIT_WORKFLOW.md) — branching, tags, releases and secret hygiene
- [CHANGELOG.md](CHANGELOG.md) — release notes
