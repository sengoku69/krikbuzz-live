# Krikbuzz Live — Production Runbook (Railway)

Operational runbook for the public production deployment. It covers the
architecture, the exact provisioning steps, environment variables, migrations,
admin provisioning, smoke tests, backups, rollback and incident response.

> **Approval boundary.** No Railway account, paid plan, domain, DNS record or
> public deployment has been created. Everything below is prepared and verified
> locally (unit/integration tests, server and web builds, runtime proxy smoke
> test). Provisioning requires a Railway account/token and explicit approval.

---

## 1. Architecture (split roles)

```
                 HTTPS / WSS
  Browsers ────────────────▶ web  (Next.js standalone, :3000)
                              │  /api/* proxied at RUNTIME via BACKEND_URL
                              ▼
                             api  (Express + native WS /ws, :4000)
                              │  WORKERS_ENABLED=false, SIMULATOR_AUTOSTART=false
              ┌───────────────┼───────────────────┐
              ▼               ▼                   ▼
        PostgreSQL 18     Redis 8            worker (:4100 /health)
        (source of truth) (Pub/Sub, limits)   simulator + AI/push outboxes
                                              publishes committed balls and
                                              commentary/summary events to Redis
```

| Service    | Image                                                     | Command                                                  | Public?         | Replicas |
| ---------- | --------------------------------------------------------- | -------------------------------------------------------- | --------------- | -------- |
| `web`      | `ghcr.io/sengoku69/krikbuzz-live-web:<sha>`               | default (`node apps/web/server.js`)                      | Yes (HTTPS)     | 1        |
| `api`      | `ghcr.io/sengoku69/krikbuzz-live-api:<sha>`               | `node apps/server/dist/server.js`                        | Yes (HTTPS+WSS) | 1+       |
| `worker`   | `ghcr.io/sengoku69/krikbuzz-live-api:<sha>`               | `node apps/server/dist/worker.js`                        | No (private)    | 1        |
| `postgres` | Railway PostgreSQL template (PostgreSQL 18)               | managed                                                  | No (private)    | 1        |
| `redis`    | Railway Redis template                                    | managed                                                  | No (private)    | 1        |
| `migrate`  | API image, one-shot (Railway Pre-Deploy Command on `api`) | `node node_modules/prisma/build/index.js migrate deploy` | No              | one-shot |

The web image proxies `/api/*` at request time (`apps/web/app/api/[...path]/route.ts`
reads `BACKEND_URL` on every request), so the same image works with any API
hostname or private hostname. The browser WebSocket URL defaults to same-origin
(`wss://<web-host>/ws`); the API host is a separate public hostname, so the web
image must be built with `NEXT_PUBLIC_WS_URL=wss://<api-host>` (see §4).

## 2. Prerequisites

- Railway account with the **Hobby** plan (always-on services; Free sleeps after
  5–10 min without outbound traffic and allows only 3 services).
- Railway CLI (`npm i -g @railway/cli`) or a project token (`RAILWAY_TOKEN`) /
  account token (`RAILWAY_API_TOKEN`) for automation.
- A GitHub `production` Environment with required reviewers (the manual deploy
  workflow is gated on it).
- A cryptographically random `JWT_SECRET` (`openssl rand -base64 48`), a
  `METRICS_TOKEN`, an admin email/password (one-time, via the secret manager),
  and optionally an AI provider key and VAPID keys.

## 3. Provisioning (one-time, requires approval)

All commands run from the repository root. `--project` / `--environment` flags
may be used instead of linking.

```bash
# 1. Create the project and link it.
railway init --name krikbuzz-live
railway link

# 2. Provision PostgreSQL 18 and Redis (private networking by default).
railway add --database postgres
railway add --database redis
```

Rename the services `postgres` and `redis` (or keep the generated names and
update the references in §4). Do **not** enable a TCP proxy/public networking on
either database.

### 3.1 Services from immutable images

Create the three application services in the Railway dashboard (or CLI) using
the SHA-tagged images from the release workflow:

- `api` → `ghcr.io/sengoku69/krikbuzz-live-api:sha-<full-sha>`
- `worker` → `ghcr.io/sengoku69/krikbuzz-live-api:sha-<full-sha>`
  (override start command to `node apps/server/dist/worker.js`)
- `web` → `ghcr.io/sengoku69/krikbuzz-live-web:sha-<full-sha>`

Do not use `:latest` as the deployment identity; pin the immutable SHA tag (or
digest) and redeploy by updating the tag.

Railway reads `PORT` for HTTP services. Set `PORT=3000` on `web` and
`PORT=4000` on `api`. The worker's health port is `WORKER_HEALTH_PORT=4100`
(private; do not generate a public domain).

### 3.2 Region

Use **Southeast Asia (Singapore)** (`asia-southeast1-eqsg3a`) for every service
and both databases — closest Railway region to India (Railway has no India
region). All services in one environment share private networking.

### 3.3 Health checks

| Service  | Path          | Port | Notes                             |
| -------- | ------------- | ---- | --------------------------------- |
| `api`    | `/api/health` | 4000 | Returns `{"status":"ok"}`         |
| `worker` | `/health`     | 4100 | `{"status":"ok","role":"worker"}` |
| `web`    | `/`           | 3000 | Next.js home page (200)           |

Set the health check path in each service's Settings → Deploy → Healthcheck.

## 4. Environment variables

Set these per service in the Railway dashboard (or `railway variable set`).
Never commit real values. `${...}` references below are Railway variable
references to the database services.

### Shared / API (`api`)

| Variable                         | Value / notes                                                         |
| -------------------------------- | --------------------------------------------------------------------- |
| `NODE_ENV`                       | `production`                                                          |
| `PORT`                           | `4000`                                                                |
| `LOG_LEVEL`                      | `info`                                                                |
| `DATABASE_URL`                   | `${{postgres.DATABASE_URL}}`                                          |
| `REDIS_URL`                      | `${{redis.REDIS_URL}}`                                                |
| `JWT_SECRET`                     | `openssl rand -base64 48` (≥ 32 chars)                                |
| `JWT_EXPIRES_IN`                 | `1d` (shorter than the default `7d`; logout is client-side)           |
| `AUTH_COOKIE_NAME`               | `krikbuzz_session`                                                    |
| `AUTH_COOKIE_SECURE`             | `true`                                                                |
| `CORS_ORIGINS`                   | `https://<web-host>` (exact web origin, comma-separated)              |
| `TRUST_PROXY`                    | `1`                                                                   |
| `WORKERS_ENABLED`                | `false` (API instance must not start workers)                         |
| `SIMULATOR_AUTOSTART`            | `false` (worker owns the simulator)                                   |
| `METRICS_ENABLED`                | `true`                                                                |
| `METRICS_TOKEN`                  | `openssl rand -hex 32` (required for public `/api/metrics`)           |
| `REALTIME_RECONCILE_INTERVAL_MS` | `5000`                                                                |
| `WS_HEARTBEAT_INTERVAL_MS`       | `30000`                                                               |
| `SIMULATION_INTERVAL_MS`         | `3000`                                                                |
| `SIMULATOR_LOCK_KEY`             | `727001`                                                              |
| `AI_PROVIDER`                    | `gemini` (or `groq` / `openrouter`; `mock` is rejected in production) |
| `AI_API_KEY`                     | provider key from the secret manager                                  |
| `AI_MODEL`                       | `gemini-2.5-flash-lite` (default; set explicitly)                     |
| `AI_TIMEOUT_MS`                  | `8000`                                                                |
| `AI_MAX_RETRIES`                 | `2`                                                                   |
| `PUSH_VAPID_PUBLIC_KEY`          | `npm run push:keys` output (public)                                   |
| `PUSH_VAPID_PRIVATE_KEY`         | `npm run push:keys` output (secret)                                   |
| `PUSH_VAPID_SUBJECT`             | `mailto:admin@<your-domain>`                                          |
| `PUSH_PREDICTION_RESULTS`        | `true`                                                                |

### Worker (`worker`)

Same as `api`, with:

| Variable              | Value                                                      |
| --------------------- | ---------------------------------------------------------- |
| `WORKERS_ENABLED`     | `true`                                                     |
| `SIMULATOR_AUTOSTART` | `true` (single replica; advisory lock prevents duplicates) |
| `WORKER_HEALTH_PORT`  | `4100`                                                     |
| `PORT`                | not used (worker serves only the private health server)    |

### Web (`web`)

| Variable               | Value / notes                                                      |
| ---------------------- | ------------------------------------------------------------------ |
| `NODE_ENV`             | `production`                                                       |
| `PORT`                 | `3000`                                                             |
| `BACKEND_URL`          | `http://api.railway.internal:4000` (runtime, private networking)   |
| `NEXT_PUBLIC_SITE_URL` | `https://<web-host>` (build-time; rebuild the image if it changes) |
| `NEXT_PUBLIC_WS_URL`   | `wss://<api-host>` (build-time; rebuild the image if it changes)   |

`NEXT_PUBLIC_*` values are inlined into the browser bundle at build time. The
release workflow reads `vars.NEXT_PUBLIC_SITE_URL` and `vars.NEXT_PUBLIC_WS_URL`
from GitHub; set them in the repository **Variables** before triggering a
release, then let the workflow publish a new SHA-tagged web image.

### Secrets generation

```bash
openssl rand -base64 48        # JWT_SECRET
openssl rand -hex 32           # METRICS_TOKEN
npm run push:keys              # VAPID keys (private key is a secret)
```

## 5. Database migrations

Run committed migrations **before** the new API/worker starts. Never run
`prisma migrate reset`, `db push --force-reset`, or seed production with
destructive scripts.

**Railway Pre-Deploy Command (recommended):** on the `api` service set
Settings → Deploy → Pre-Deploy Command to:

```
node node_modules/prisma/build/index.js migrate deploy
```

Pre-deploy commands run in a separate container inside Railway's private network
with the service's environment variables (`DATABASE_URL`), before the new
deployment becomes active. If the migration fails, the deployment fails and the
previous API version stays live. Set a pre-deploy timeout (e.g. 300 s).

**Manual alternative** (from a checkout, with the production `DATABASE_URL`
injected by Railway):

```bash
railway run --service api node node_modules/prisma/build/index.js migrate deploy
railway run --service api node node_modules/prisma/build/index.js migrate status
```

Migrations are additive (new tables/columns with defaults). Take a backup first
(§8).

## 6. Admin provisioning

Admin accounts are created only through the seed script with a password supplied
at runtime; never commit it and never use a publicly known password.

```bash
# Generate a one-time strong password and store it in the Railway secret manager.
# Set ADMIN_EMAIL / ADMIN_PASSWORD on the api service (or pass them for one run):
railway run --service api \
  ADMIN_EMAIL=admin@<your-domain> \
  ADMIN_PASSWORD=<one-time-secret> \
  node apps/server/dist/seed.mjs
```

After provisioning, remove `ADMIN_PASSWORD` from the service variables (it is
only read by the seed script) and keep the password in the secret manager.
Verify: public signup always creates `FAN`; `FAN` calls to `/api/admin/overview`
and `/api/matches/demo/simulate` return `403`.

## 7. Deployment order

1. Provision project, PostgreSQL, Redis (private networking).
2. Configure variables/secrets for `api`, `worker`, `web`; set the `api`
   Pre-Deploy Command (§5).
3. Deploy `api` from the SHA-pinned image (the pre-deploy command applies
   migrations first); wait for `/api/health` → `200`.
4. Generate the API domain (or custom domain) and record `https://<api-host>`.
5. Set `CORS_ORIGINS=https://<web-host>` and `NEXT_PUBLIC_WS_URL=wss://<api-host>`.
6. Deploy `worker` from the SHA-pinned API image with the worker command; wait
   for its private `/health` → `200`.
7. Verify the simulator leader: `GET /api/health/ready` on the API reports
   `checks.simulator: "ok"` and `GET /api/matches/demo` shows a fresh
   `lastBallAt` and increasing `sequence`.
8. Build/publish the web image with the correct `NEXT_PUBLIC_*` build args
   (release workflow), deploy `web`, generate its domain.
9. Provision the initial admin (§6) and verify the demo data exists.
10. Run the smoke tests (§9).

`api` must be deployed before `worker` so the migration that creates the
`SimulatorState` control table is applied before the worker starts.

## 8. Backups, PITR and restore drill

- Enable **Railway PostgreSQL PITR** (Backups tab → Enable PITR). Railway keeps
  ~4 weeks of WAL/base backups in a storage bucket; restore creates a **new**
  service, never touching the source.
- Enable scheduled volume backups on PostgreSQL: Daily (6 days), Weekly (27
  days), Monthly (89 days). Railway enables these by default for databases on
  Pro; on Hobby turn them on manually.
- Target **RPO ≤ 5 min** (PITR WAL archiving) and **RTO ≤ 1 h**.
- Before every migration, take a manual backup / note the PITR timestamp.
- Logical backup alternative (works anywhere): `npm run db:backup` with the
  production `DATABASE_URL` from a secure shell; store the dump encrypted
  off-host (`backups/` is gitignored).
- Restore drill: use **Restore into new service** (backup) or **Restore to this
  moment** (PITR), verify the restored copy, then cut over by repointing
  `DATABASE_URL`. Never restore into the live production database.

Post-restore verification queries and checks are in
`docs/DISASTER_RECOVERY.md` §5 (ball sequence contiguity, prediction totals,
commentary uniqueness, health/readiness, `/api/matches/demo`).

## 9. Production smoke tests

```bash
# Public access
curl -fsS https://<web-host>/ | head
curl -fsS https://<web-host>/manifest.webmanifest
curl -fsS -o /dev/null -w "%{http_code}\n" https://<web-host>/sw.js

# Health and readiness (through the web proxy and directly on the API)
curl -fsS https://<web-host>/api/health          # {"status":"ok"}
curl -fsS https://<api-host>/api/health
curl -fsS https://<api-host>/api/health/ready    # database/redis/websocket/simulator ok

# Metrics require the bearer token
curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" https://<api-host>/api/metrics | head
curl -sS -o /dev/null -w "%{http_code}\n" https://<api-host>/api/metrics   # 401 without token

# Real persisted match state
curl -fsS https://<web-host>/api/matches/demo | head -c 400

# Auth + role enforcement
# - signup through the browser → cookie is Secure/HttpOnly/SameSite=Lax
# - FAN POST /api/matches/demo/simulate → 403
# - ADMIN login → /api/admin/overview → 200

# WebSocket path (browser or load test)
API_URL=https://<api-host> WS_URL=wss://<api-host> CLIENTS=50 BALLS=10 npm run test:load
```

Browser checks: home page loads over HTTPS with no mixed content, demo match
shows **Demo · simulated feed**, Match Centre reaches **LIVE**, balls update
without reload, reconnect/replay works, predictions/leaderboard/chat/Ask behave,
PWA manifest + service worker register, AI commentary appears when a provider is
configured, push opt-in works when VAPID keys are configured.

## 10. Monitoring and alerts

- Scrape `https://<api-host>/api/metrics` with the bearer `METRICS_TOKEN`.
- Probe `https://<api-host>/api/health` (liveness) and `/api/health/ready`
  (readiness) from an external uptime monitor.
- Alert thresholds are documented in `docs/ARCHITECTURE.md` (API down,
  PostgreSQL down, Redis down, simulator stopped, commentary/summary/notification
  backlog, AI failures, sequence gaps, 5xx rate, latency, ball delivery latency).
- Worker liveness: Railway health check on `WORKER_HEALTH_PORT/health` (private);
  `krikbuzz_simulator_running` gauge on the API reflects the worker heartbeat.

## 11. Rollback and incident response

**Application rollback (safe):**

1. Keep the database intact — do not roll back or reset migrations.
2. Redeploy the previous verified SHA image for `api`, `worker`, `web`
   (Railway → Deployments → select previous deployment → Redeploy, or update the
   image tag and redeploy).
3. Verify `/api/health`, `/api/health/ready`, WebSocket delivery and that only
   one simulator leader exists (advisory lock + `krikbuzz_simulator_running`).
4. Confirm historical match data is intact (`/api/matches/demo` sequence never
   decreases; `/api/matches/demo/balls?since=<old>` still returns rows).

**Database migration rollback:** migrations are additive/backward-compatible for
one release; never run a destructive down-migration in production. If a migration
must be reverted, restore the pre-migration backup/PITR point into a new service
and cut over (requires human approval).

**Incident playbook:**

| Symptom                     | Action                                                                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| API unhealthy               | Check Railway logs; verify `DATABASE_URL`/`REDIS_URL`; restart or roll back image.                                                        |
| Worker down / simulator off | Restart `worker`; confirm `/health`; verify `SIMULATOR_AUTOSTART=true` and lock key.                                                      |
| Redis outage                | API stays up (DEGRADED); clients recover from PostgreSQL replay; restart Redis service.                                                   |
| PostgreSQL outage           | API returns 503; wait for Railway recovery or restore/PITR to a new service and repoint.                                                  |
| AI provider outage          | Non-AI features continue; moderation/Ask return 503 (fail closed); commentary/summary jobs retry then FAILED. Fix key or switch provider. |
| Push outage                 | Jobs retry then FAILED/SKIPPED; scoring/ball processing unaffected.                                                                       |
| Suspected secret leak       | Rotate `JWT_SECRET` (invalidates sessions), `METRICS_TOKEN`, AI/VAPID keys; redeploy.                                                     |
| Public deployment switch    | Requires explicit owner approval; announce, then flip DNS/domain.                                                                         |

## 12. Known limitations

- `mock` AI is rejected in production; without a real provider key chat
  moderation/Ask return 503 and commentary/summary jobs remain pending/failed.
- Logout is client-side (stateless JWT remains valid until expiry); use a short
  `JWT_EXPIRES_IN` and rotate `JWT_SECRET` on incident.
- General/auth per-IP rate limiters are in-memory per API instance; chat/ask/
  prediction limits are Redis-distributed.
- Railway has no India region; Singapore is the closest.
- The demo match is simulated and labelled as such.
