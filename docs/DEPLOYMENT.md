# Krikbuzz Live — Production Deployment Guide

This guide describes the production architecture, hosting options, container
images, configuration, deployment steps, CI/CD and verification. It reflects
the actual repository state (Phases 1–7) and is honest about what was executed
locally versus what requires external accounts or Docker.

> **Approval boundary.** No hosting account, domain, DNS record, paid resource
> or public deployment has been created. Everything in this repository is
> prepared and verified locally; the steps that need credentials are marked
> **requires account**.

---

## 1. Production architecture

```
                        ┌──────────────────────────────┐
   Browsers / PWAs ────▶│ Reverse proxy / CDN (TLS)    │
   (HTTPS + WSS)        │  - serves /api/* → web proxy │
                        │  - forwards /ws  → api:4000  │
                        └───────┬───────────────┬──────┘
                                │               │
                     ┌──────────▼─────┐  ┌──────▼───────────┐
                     │ web (Next.js)  │  │ api (Express)    │
                     │ :3000          │─▶│ :4000            │
                     │ /api/* proxy   │  │ REST + native WS │
                     │ PWA + SW       │  │ WORKERS_ENABLED= │
                     └────────────────┘  │ false            │
                                         └───┬───────┬──────┘
                                             │       │
                     ┌───────────────────────┘       └───────────────┐
                     ▼                                               ▼
             ┌───────────────┐                              ┌─────────────────┐
             │ PostgreSQL 18 │◀──────────────┐              │ Redis 8         │
             │ source of     │               │              │ Pub/Sub + rate  │
             │ truth         │               │              │ limits          │
             └───────────────┘               │              └────────┬────────┘
                     ▲                       │                       ▲
                     │                       │                       │
             ┌───────┴───────────────────────┴───────────────────────┴───────┐
             │ worker process (`apps/server/dist/worker.js`)                 │
             │  - AI commentary outbox worker                                │
             │  - AI innings summary outbox worker                           │
             │  - push notification outbox worker                            │
             │  - prediction reconciliation                                  │
             │  - simulator worker (single leader via PG advisory lock)      │
             └───────────────────────────────────────────────────────────────┘
                     │                                         │
                     ▼                                         ▼
            AI provider (Gemini / Groq /                 Web Push service
            OpenRouter / Bedrock)                        (FCM / Mozilla / APNs)
```

### 1.1 Process responsibilities

| Process        | Entry point                                                 | Responsibilities                                                                                                                                                                                    | Scaling                                                                                                                                   |
| -------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **web**        | `apps/web` (`next start` / standalone `apps/web/server.js`) | Next.js App Router UI, PWA manifest + service worker, `/api/*` rewrite proxy to the API, `/ws` does **not** go through web by default (see §1.2)                                                    | Stateless — scale horizontally behind a load balancer                                                                                     |
| **api**        | `apps/server/dist/server.js`                                | REST API, native WebSocket server (`/ws`), Redis Pub/Sub subscriber + publisher, readiness, metrics. With `WORKERS_ENABLED=false` and `SIMULATOR_AUTOSTART=false` it runs no background jobs        | Stateless — scale horizontally; every instance receives every ball via Redis                                                              |
| **worker**     | `apps/server/dist/worker.js`                                | Durable outbox workers (commentary, innings summaries, push notifications), prediction reconciliation, and the simulator when `SIMULATOR_AUTOSTART=true`. Exposes `/health` on `WORKER_HEALTH_PORT` | 1 replica recommended (simulator is single-leader via PostgreSQL advisory lock; workers claim jobs atomically so extra replicas are safe) |
| **migrate**    | `prisma migrate deploy` (one-shot)                          | Applies committed, additive migrations before API/worker start                                                                                                                                      | Run once per release                                                                                                                      |
| **seed**       | `npm run db:seed` (one-shot, optional)                      | Seeds teams/players/demo match; provisions an ADMIN only when `ADMIN_PASSWORD` is set                                                                                                               | Run once per environment                                                                                                                  |
| **PostgreSQL** | managed or container                                        | Source of truth for users, matches, balls, predictions, chat, commentary, summaries, push subscriptions, outboxes                                                                                   | Managed HA / backups / PITR                                                                                                               |
| **Redis**      | managed or container                                        | Pub/Sub fan-out (`krikbuzz:match:{id}:balls\|chat\|commentary\|summary`) and distributed rate limits (chat, ask)                                                                                    | Managed Redis with AOF                                                                                                                    |

> Running everything in one API process is also supported (default
> `WORKERS_ENABLED=true`): workers are claim-safe across instances, and the
> simulator stays single-leader via the advisory lock. The separated layout is
> recommended for production so web traffic and background AI/push work do not
> compete for the same CPU/memory.

### 1.2 WebSocket routing in production

`apps/web/services/realtime.ts` chooses the WebSocket origin as follows:

1. `NEXT_PUBLIC_WS_URL` (e.g. `wss://api.krikbuzz.example`) — always wins. Set it
   when the API has its own public hostname.
2. Loopback hosts (`localhost` / `127.0.0.1` on a port other than 4000) — local
   dev and Playwright e2e, where Next.js runs on `:3000` and the API on `:4000`.
3. Otherwise **same-origin** (`wss://<web-host>/ws`). The reverse proxy must
   forward WebSocket upgrades for `/ws` to the API service (`api:4000`), with
   `Upgrade`/`Connection` headers preserved and a read timeout long enough for
   idle connections (heartbeat every 30 s).

The WebSocket upgrade validates the `Origin` header against `CORS_ORIGINS`, so
the public web origin must be listed there.

---

## 2. Hosting options compared

| Concern                           | Vercel (web) + Render/Railway/Fly.io (api + worker) + Neon (PG) + Upstash (Redis)                                                                                                                                       | Single-host Docker Compose (any VPS)                | AWS (ECS/Fargate + RDS + ElastiCache + CloudFront) |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| **Next.js hosting**               | Best-in-class (Vercel)                                                                                                                                                                                                  | Self-managed Node server                            | CloudFront + ALB or Amplify                        |
| **Native WebSockets**             | ✅ Render / Railway / Fly all support long-lived WS (Fly.io and Railway on raw TCP/HTTP; Render Web Services support WS). ⚠️ **Vercel serverless cannot host the WS server** — the API must run on a persistent process | ✅ full control                                     | ✅ ALB supports WS                                 |
| **Persistent background workers** | ✅ Render Background Worker / Railway worker service / Fly.io process group (`[processes] worker = ...`)                                                                                                                | ✅ compose `worker` service                         | ✅ ECS service                                     |
| **PostgreSQL**                    | Neon (serverless, branching, PITR) or Render Postgres                                                                                                                                                                   | Self-managed PG 18 container with volume            | RDS/Aurora (PITR, Multi-AZ)                        |
| **Redis compatibility**           | Upstash Redis (TCP/TLS `rediss://` works with node-redis) or Render Key Value / Railway Redis                                                                                                                           | Redis 8 container                                   | ElastiCache (cluster mode disabled, Pub/Sub)       |
| **Regional latency (India)**      | Neon `ap-south-1` (Mumbai), Upstash `ap-south-1`, Render Singapore (`singapore`) or Fly `bom` (Mumbai) — lowest for Indian cricket fans                                                                                 | Choose an Indian region VPS (e.g. Mumbai/Bangalore) | `ap-south-1` Mumbai                                |
| **Pricing**                       | Free/cheap tiers to start; Neon + Upstash usage-based; Render/Railway/Fly ~$5–10/mo per service; Vercel Hobby/Pro                                                                                                       | One VPS (~$5–20/mo) runs everything                 | Pay-as-you-go; highest ops overhead                |
| **Scaling**                       | Managed autoscaling; WS scaling depends on platform                                                                                                                                                                     | Manual / vertical                                   | Auto-scaling groups                                |
| **Deployment complexity**         | Low (git push, Dockerfile)                                                                                                                                                                                              | Medium (you run the host)                           | High                                               |
| **Operational requirements**      | Low — provider handles backups, TLS, logs                                                                                                                                                                               | You handle backups, TLS, updates, monitoring        | Medium–high                                        |
| **Vendor lock-in**                | Low: standard Next.js, Express, Prisma, Redis protocol; container images run anywhere                                                                                                                                   | Lowest                                              | Medium                                             |

### 2.1 Recommendation

**For this project (an assignment/evaluation deployment with Indian fans):**

1. **Primary recommendation — containers on a persistent host:**
   **Fly.io** (region `bom`, Mumbai) or **Railway** running the three images
   from this repo (`Dockerfile` for `api` + `worker`, `Dockerfile.web` for `web`),
   with **Neon** PostgreSQL (`ap-south-1`, PITR + branching) and **Upstash Redis**
   (`ap-south-1`). Why: native WebSocket support, long-running worker processes,
   lowest latency to Indian users, Dockerfiles are already provided and portable,
   and no code changes are needed (same-origin `/ws` via Fly/Railway proxy or a
   `NEXT_PUBLIC_WS_URL`).
2. **Simplest all-in-one alternative — Render** (`web`, `api`, `worker` as three
   services from the same repo, Render Postgres + Render Key Value, Singapore
   region): the managed worker service maps directly to `apps/server/dist/worker.js`.
3. **If using Vercel for the Next.js frontend**, host `api` and `worker` on
   Render/Railway/Fly and set `NEXT_PUBLIC_WS_URL=wss://<api-host>` plus
   `CORS_ORIGINS=https://<vercel-domain>` — Vercel cannot run the WebSocket
   server or the workers.
4. **Single VPS with `docker-compose.prod.yml`** is the lowest-cost option when
   you want full control; the compose file is ready and roles are separated.

Everything is containerised with standard OCI images and 12-factor env vars, so
switching providers requires no application changes.

### 2.2 Managed service compatibility checklist

| Dependency  | Requirement                                                                                 | Compatible examples                                                              |
| ----------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| PostgreSQL  | 16+ (18 used in dev); `SELECT ... FOR UPDATE`; advisory locks; Prisma driver adapter (`pg`) | Neon, Supabase, Render Postgres, Railway, RDS/Aurora, Cloud SQL                  |
| Redis       | 6+ (8 used in dev); Pub/Sub; Lua `EVAL`; sorted sets; `rediss://` TLS                       | Upstash, Render Key Value, Railway Redis, ElastiCache (non-cluster), Redis Cloud |
| AI provider | Optional — Gemini, Groq, OpenRouter, Bedrock; empty disables AI features                    | —                                                                                |
| Web Push    | Optional — VAPID keys; `web-push` talks to browser push services                            | FCM (Chrome/Edge), Mozilla autopush (Firefox), APNs (Safari)                     |

> **Note on Redis Pub/Sub with Upstash:** Upstash supports Pub/Sub over TCP
> (`rediss://`) with node-redis. If the plan restricts Pub/Sub, use Render Key
> Value / Railway Redis / ElastiCache instead.

---

## 3. Environment configuration

All variables are validated at startup (`apps/server/src/config/env.ts`); the
API refuses to boot with a readable error when required values are missing.
See `.env.example` for the complete annotated list.

### 3.1 Required in production

| Variable                  | Notes                                                                            |
| ------------------------- | -------------------------------------------------------------------------------- |
| `NODE_ENV=production`     | Rejects the `mock` AI adapter; JSON structured logs                              |
| `DATABASE_URL`            | Managed PostgreSQL URL (TLS as required by provider)                             |
| `REDIS_URL`               | `redis://` or `rediss://` URL                                                    |
| `JWT_SECRET`              | ≥ 32 random chars (`openssl rand -base64 48`)                                    |
| `CORS_ORIGINS`            | Exact public web origin(s), comma-separated, e.g. `https://krikbuzz.example`     |
| `AUTH_COOKIE_SECURE=true` | Only when served over HTTPS (always in production)                               |
| `PORT`                    | API port (default 4000)                                                          |
| `BACKEND_URL` (web)       | API base URL used by the Next.js `/api/*` rewrite (`http://api:4000` in compose) |

### 3.2 Optional feature configuration

| Feature                                                  | Variables                                                                                                                                                                                                                                             | When empty                                                                                                                                                         |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AI (chat moderation, commentary, Ask, innings summaries) | `AI_PROVIDER` (`gemini`/`groq`/`openrouter`/`bedrock`), `AI_API_KEY`, `AI_MODEL`, `AI_API_KEY_SECRET`, `AI_BASE_URL`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION` | AI features disabled honestly: chat POST → 503 `MODERATION_UNAVAILABLE`, Ask → 503 `AI_UNAVAILABLE`, commentary/summary jobs stay `PENDING`. Everything else works |
| Web Push                                                 | `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_VAPID_SUBJECT`, `PUSH_WORKER_INTERVAL_MS`, `PUSH_PREDICTION_RESULTS`                                                                                                                         | Push disabled; notification jobs are `SKIPPED`; UI says push is not configured                                                                                     |
| Background jobs                                          | `WORKERS_ENABLED`, `WORKER_HEALTH_PORT`, `COMMENTARY_WORKER_INTERVAL_MS`, `COMMENTARY_MAX_ATTEMPTS`, `SUMMARY_WORKER_INTERVAL_MS`, `SUMMARY_MAX_ATTEMPTS`, `PREDICTION_RECONCILE_INTERVAL_MS`                                                         | Defaults applied                                                                                                                                                   |
| Simulator                                                | `SIMULATOR_AUTOSTART`, `SIMULATION_INTERVAL_MS` (≥ 500, default 3000), `SIMULATOR_LOCK_KEY`                                                                                                                                                           | Defaults applied; set `SIMULATOR_AUTOSTART=false` on API-only instances and `true` on the worker                                                                   |
| Observability                                            | `LOG_LEVEL`, `METRICS_ENABLED`, `METRICS_TOKEN`, `TRUST_PROXY`, `JSON_BODY_LIMIT`                                                                                                                                                                     | Metrics public at `/api/metrics` when `METRICS_TOKEN` is empty — set a token or restrict the route at the proxy                                                    |
| Web metadata                                             | `NEXT_PUBLIC_SITE_URL` (build/runtime), `NEXT_PUBLIC_WS_URL` (build-time, only when the API has a separate host)                                                                                                                                      | Defaults to `http://localhost:3000` / same-origin WS                                                                                                               |

**Never expose private values through `NEXT_PUBLIC_*`.** Only `NEXT_PUBLIC_SITE_URL`
and `NEXT_PUBLIC_WS_URL` are build-time public values. VAPID private key, JWT
secret, database URL, AI keys and `METRICS_TOKEN` stay server-side only.

### 3.3 Generating secrets

```bash
openssl rand -base64 48        # JWT_SECRET
npm run push:keys              # PUSH_VAPID_PUBLIC_KEY / PUSH_VAPID_PRIVATE_KEY
```

---

## 4. Container images

| Image               | Dockerfile       | Base                                  | User                  | Notes                                                                                                                                                         |
| ------------------- | ---------------- | ------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `krikbuzz-live-api` | `Dockerfile`     | `node:22-bookworm-slim` (multi-stage) | `krikbuzz` (uid 1001) | Contains `server.js`, `worker.js`, generated Prisma client, Prisma CLI + migrations. Production deps only. Healthcheck on `/api/health` (override for worker) |
| `krikbuzz-live-web` | `Dockerfile.web` | `node:22-bookworm-slim` (multi-stage) | `krikbuzz` (uid 1001) | Next.js `output: 'standalone'` (`.next/standalone`), static assets, `public/` (manifest, icons, `sw.js`). No dev deps or source                               |

Roles from the API image:

```bash
# API (REST + WebSocket only; no background workers)
node apps/server/dist/server.js            # WORKERS_ENABLED=false SIMULATOR_AUTOSTART=false

# Worker (outboxes + single-leader simulator)
node apps/server/dist/worker.js            # WORKERS_ENABLED=true  SIMULATOR_AUTOSTART=true

# One-shot migrations
node node_modules/prisma/build/index.js migrate deploy

# One-shot seed (optional; ADMIN_PASSWORD provisions an admin)
node apps/server/dist/seed.mjs
```

> The compose `migrate` service runs `node node_modules/prisma/build/index.js migrate deploy`.
> The lockfile resolves `prisma` as a production dependency (through the
> `@prisma/client` peer/override), so it survives `npm prune --omit=dev` in the
> image. If a future dependency change moves it to dev-only, either move it back
> to `dependencies` or run `npx prisma migrate deploy` from CI / a checkout
> instead. See _Verification limitations_ below — Docker was not available on
> the build machine, so the image build was not executed here.

### 4.1 Compose stack (single host)

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGINS, AUTH_COOKIE_SECURE=true, AI_*, PUSH_VAPID_*
docker compose -f docker-compose.prod.yml up --build -d
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f api worker web
```

Services: `postgres` (volume `krikbuzz_prod_postgres_data`), `redis` (volume
`krikbuzz_prod_redis_data`), `migrate` (one-shot), `api`, `worker`, `web`
(published on `${WEB_PORT:-3000}`). PostgreSQL and Redis are not published to
the host. TLS is terminated by a reverse proxy in front of `web` (forward `/ws`
upgrades to `api:4000`).

### 4.2 Local verification performed (no Docker available)

Docker is not installed on the build machine (`docker: command not found`), so
image builds were **not executed**. What was verified locally instead:

- `npm run build:server` produces `apps/server/dist/server.js`, `worker.js`
  and a shared chunk; the built `server.js` was started against PostgreSQL +
  Redis and served `/api/health`, `/api/health/ready` and `/api/metrics`.
- The built `worker.js` was started and reported healthy at `/health` with all
  four workers `ok`.
- `npm run build:web` produces the production Next.js build including `/profile`
  and `/offline`; `next start` served the app and proxied `/api/health`.
- `NEXT_OUTPUT=standalone npm run build:web` was not run here; the config
  supports it for the web image.

---

## 5. Deployment steps (any host)

1. **Provision** PostgreSQL and Redis; create the database and a least-privilege
   application user (not the superuser).
2. **Configure secrets** in the platform's secret manager:
   `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `CORS_ORIGINS`,
   `AUTH_COOKIE_SECURE=true`, and optionally AI + Push keys + `METRICS_TOKEN`.
3. **Run migrations** (one-shot job before API/worker):
   `npx prisma migrate deploy`.
4. **Seed** (optional, once): `ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run db:seed`.
   Never commit the admin password.
5. **Deploy the worker** with `WORKERS_ENABLED=true` and
   `SIMULATOR_AUTOSTART=true` on exactly one replica.
6. **Deploy the API** with `WORKERS_ENABLED=false`, `SIMULATOR_AUTOSTART=false`.
   Configure the health check path `/api/health/ready` (and liveness `/api/health`).
7. **Deploy the web app** with `BACKEND_URL=http://<api-internal>:4000` and, if the
   API has its own public hostname, build with `NEXT_PUBLIC_WS_URL=wss://<api-host>`.
8. **Reverse proxy / load balancer:** terminate TLS; route `/` to `web`; route
   `/ws` with WebSocket upgrade support to `api:4000` (or set `NEXT_PUBLIC_WS_URL`);
   optionally route `/api/health*` and `/api/metrics` to `api:4000` directly
   (restrict `/api/metrics` to the monitoring network or require `METRICS_TOKEN`).
9. **Verify** with the smoke commands in §7 and the post-recovery checklist in
   `docs/DISASTER_RECOVERY.md`.
10. **Backups:** enable managed PITR; schedule `npm run db:backup` to off-host
    storage if the provider has no long retention.

### 5.1 Zero/low-downtime releases

- Migrations are additive and backward-compatible for one release: run
  `migrate deploy` first, then roll the API/worker/web deployments.
- The simulator is single-leader: during a rolling worker deploy the advisory
  lock transfers automatically when the old worker exits.
- WebSocket clients reconnect with `since` and replay missed balls after an API
  instance is replaced.

---

## 6. CI/CD

### 6.1 Pull request pipeline — `.github/workflows/ci.yml`

Runs on every push/PR to `main`:

1. `npm ci`
2. `npm run build:packages`
3. `npm run db:generate`
4. `npm run db:deploy` against a PostgreSQL 18 service container
5. `npm run typecheck`
6. `npm run lint`
7. `npm run format:check`
8. `npm test` (shared + cricket-engine + contract + integration — integration
   tests need PostgreSQL and Redis)
9. `npm run build:server`
10. `npm run build:web`
11. `npm audit --audit-level=high`

> **Note:** the existing Phase 1–3 workflow ran steps 1–10 but had no Redis
> service, so realtime integration tests would be skipped/failed. Phase 7
> adds a Redis 8 service, `METRICS`/`PUSH` test env, the audit step and the
> release workflow (`.github/workflows/release.yml`).

### 6.2 Main-branch release workflow — `.github/workflows/release.yml`

On pushes to `main` (and manual `workflow_dispatch`):

1. Runs the full verification suite again.
2. Builds the API and web images (`docker/build-push-action`) and pushes them to
   **GitHub Container Registry** (`ghcr.io/<owner>/<repo>-api`, `-web`) with
   `sha-<short>` and `latest` tags — only when `GITHUB_TOKEN` has packages
   permission (default for the repository).
3. Publishes the server bundle and web standalone output as workflow artifacts.
4. A `deploy` job is defined with `environment: production` (protected
   environment with required reviewers) and is **manual-only** — it does nothing
   unless the repository owner has configured a production environment with
   secrets (`DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KEY`). No automatic public
   deployment happens without explicit authorization.

### 6.3 Database migrations in CI/CD

- Migrations are reviewed in PRs (`prisma/migrations/**/migration.sql`).
- CI applies them to a fresh PostgreSQL 18 service container and runs the full
  integration suite against the migrated schema.
- Production applies them with `prisma migrate deploy` as a one-shot job
  **before** new API/worker pods start (compose `migrate` service or the
  platform's release command), with a pre-migration backup (see
  `docs/DISASTER_RECOVERY.md` §3.4).
- Never run `prisma migrate reset` / `db push --force-reset` against production;
  the restore script refuses to overwrite the `DATABASE_URL` database unless
  explicitly forced.

---

## 7. Post-deployment verification

```bash
# Liveness (exact contract) and readiness (database, Redis, WebSocket, simulator, workers)
curl -fsS https://<host>/api/health                 # {"status":"ok"}
curl -fsS https://<host>/api/health/ready           # status ok, checks all ok
# Metrics (requires token if configured)
curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" https://<host>/api/metrics | head
# Real persisted match state
curl -fsS https://<host>/api/matches/demo | head -c 400
# WebSocket (needs wscat or the load test)
API_URL=https://<host> WS_URL=wss://<host> npm run test:load
```

Browser check: open the web app → Home shows the live demo match with the
**Demo · simulated feed** badge → Match Centre status reaches **LIVE** → new
balls update the scoreboard without reloading → predictions, leaderboard, chat
and Ask behave as in `docs/HANDOFF.md`.

---

## 8. Verification limitations (honest status)

| Item                       | Status              | Reason / next step                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker image builds        | **Not executed**    | Docker is not installed on the build machine. Dockerfiles and compose files were reviewed and the same build commands were run natively. Run `docker build -f Dockerfile .` and `docker build -f Dockerfile.web .` on a machine with Docker before first deployment |
| Public deployment          | **Not performed**   | Requires hosting account + credentials + explicit authorization (see §0)                                                                                                                                                                                            |
| Managed PostgreSQL / Redis | **Not provisioned** | Requires account; compatibility documented in §2.2                                                                                                                                                                                                                  |
| CI workflows on GitHub     | **Not executed**    | No remote is configured in this repository; workflows are validated by review and by running the same commands locally                                                                                                                                              |
| Container-level smoke test | **Not executed**    | Blocked on Docker; native process smoke tests passed (see §4.2)                                                                                                                                                                                                     |

---

## 9. Exact commands (reference)

```bash
# Local development
npm install
cp .env.example .env                      # edit DATABASE_URL, JWT_SECRET, REDIS_URL
npm run redis:up                          # local Redis (or npm run docker:up)
npm run db:generate && npm run db:deploy
AI_PROVIDER=mock npm run dev:server       # API with deterministic mock AI
npm run dev:web                           # web on :3000

# Verification
npm run typecheck && npm run lint && npm run format:check
npm test
npm run build:packages && npm run build:server && npm run build:web
npm run test:e2e                          # servers running, API with AI_PROVIDER=mock
npm run test:load                         # 50-client WebSocket load test
npm run test:load:api                     # HTTP API load test
npm run db:backup -- --out backups/dev.dump
npm run db:restore -- backups/dev.dump --target-db krikbuzz_live_restore
npm run push:keys

# Production-style (Docker host)
docker compose -f docker-compose.prod.yml up --build -d
```
