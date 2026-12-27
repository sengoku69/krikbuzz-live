# Krikbuzz Live — Production Deployment Plan & Cost Proposal

Status date: **2026-12-27**. This document is the audit output and the
approval request that precedes any paid resource. Nothing in this document has
been provisioned. See `docs/PRODUCTION_RUNBOOK.md` for the exact steps.

---

## 1. Audit findings (current state)

| Area                       | Finding                                                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Git / `main`               | `afc20b3` → merged PR #2 (`c8a39bcd…`) with the production fixes. CI + Release green for both.                                                                                                                                                             |
| Tags                       | `v1.0.0` is an annotated tag on `55de344` (an earlier commit, not `afc20b3`); never move it. New release tag to be created after deployment.                                                                                                               |
| Published images           | `ghcr.io/sengoku69/krikbuzz-live-api:sha-<sha>` and `-web:sha-<sha>` are anonymously pullable. `latest` mirrors the newest SHA.                                                                                                                            |
| Pre-fix images (`afc20b3`) | **Blocked for split deployment:** web image baked `http://api:4000` as the `/api/*` rewrite target; standalone worker did not publish balls/commentary/summaries to Redis; admin simulator actions returned 503 on API-only instances.                     |
| Fixed images (`c8a39bcd…`) | Web `/api/*` proxy reads `BACKEND_URL` at runtime; worker publishes to Redis; `SimulatorState` control row (migration `20261227060000_simulator_state_control`) enables remote pause/step/resume and heartbeat; Gemini default is `gemini-2.5-flash-lite`. |
| New image digests          | API `sha256:f5f1739e7738658db89dc2542c4ce128b2ced6dafc7c07c96b5f226d8c1b5586`; Web `sha256:ea70f1d54a0df5cdd1a36d58f07a27b3b896977866299eb33c426a769ce41c3f`.                                                                                              |
| Local verification         | typecheck, lint, format, 309 tests (incl. new split-topology integration test), server + standalone web builds, runtime proxy smoke test (GET/POST/Set-Cookie/404).                                                                                        |
| Docker                     | Not installed on this machine; image builds run in GitHub Actions only.                                                                                                                                                                                    |
| Hosting credentials        | **None present**: no Railway CLI/token, no `RAILWAY_*`/`RENDER_API_KEY`/`AWS_*`/AI keys in the environment or CLI config files. A `vercel` CLI exists but has no token and is not the chosen provider.                                                     |
| Database / Redis           | Not provisioned in any cloud. Local PostgreSQL 18 (:5433) and Redis 8 (:6379) are used for tests only.                                                                                                                                                     |
| AI / Push                  | No provider keys or VAPID keys configured. The app boots and serves non-AI features; moderation/Ask fail closed (503); commentary/summary jobs remain pending/failed.                                                                                      |

## 2. Provider evaluation (official pricing, 2026-12-27)

### Railway (primary recommendation)

- Long-running containers from any GHCR image, native WebSockets (idle WS
  connections exempt from edge timeouts), private WireGuard networking
  (`*.railway.internal`), one-click PostgreSQL 18 + Redis, health checks,
  rollback, CLI/API, pre-deploy commands, backups + PITR.
- Region closest to India: **Southeast Asia (Singapore)**
  (`asia-southeast1-eqsg3a`). No India region.
- Plans: Free `$0` (sleeps after 5–10 min idle, 3 services, 0.5 GB RAM/service
  — unsuitable for an always-on simulator); **Hobby `$5/mo`** (always-on, `$5`
  usage included, 48 GB/48 vCPU per service); Pro `$20/mo` (`$20` included).
- Metered usage: RAM `$10/GB-month`, CPU `$20/vCPU-month`, volume
  `$0.15/GB-month`, egress `$0.05/GB`, PITR bucket storage `$0.015/GB-month`.

### Render (alternative)

- Docker images from registry, WebSockets, background workers, private
  networking, PostgreSQL + Key Value; regions include Singapore.
- Hobby workspace `$0` + compute per service (0.5c-512MB `$7/mo`, 1c-2GB
  `$25/mo`), Postgres from `$6/mo` (1 GB `$19/mo`), Key Value from `$10/mo`.
  PITR: 3 days on Hobby, 7 days on Pro (`$25/mo` workspace).
- Higher cost than Railway for this 5-service stack (~$50/mo minimal).

### VPS / DigitalOcean (alternative)

- Droplet 4 GB/2 vCPU `$24/mo` (Bangalore region available) + backups 20%
  (`$4.80`) + managed PostgreSQL 1 GiB `$15.15` + Valkey 1 GiB `$15` ≈
  `$59/mo`; you operate Docker, TLS, reverse proxy, monitoring and updates.
- Lowest control, highest operational burden; not recommended for this
  assignment timeline.

### AI provider comparison (for moderation, commentary, Ask, summaries)

| Provider / model       | Price per 1M tokens (in/out)      | Notes                                                                                                               |
| ---------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Gemini 2.5 Flash-Lite  | `$0.10 / $0.40`                   | Free tier exists but ~1,500 RPD project cap vs 28,800 commentary calls/day → paid tier required. Adapter: `gemini`. |
| Groq GPT-OSS 20B       | `$0.17 / $0.36`                   | Very fast; free tier limited (e.g. 10 RPM / 100 RPD on some models). Adapter: `groq`.                               |
| OpenRouter GPT-4o-mini | `$0.15 / $0.60` + 5.5% credit fee | Broad fallback; paid models have no plan rate limit. Adapter: `openrouter`.                                         |
| OpenRouter GPT-OSS 20B | `$0.03 / $0.13` + 5.5% fee        | Cheapest option; same adapter.                                                                                      |
| Amazon Bedrock         | Model-dependent                   | Requires AWS account/creds + `AI_MODEL`. Adapter: `bedrock`.                                                        |

**Recommendation:** **Gemini (`gemini-2.5-flash-lite`)** for the first launch —
cheapest paid text option, one key, strong structured-output behaviour; the
simulator produces one commentary call every 3 s (~28,800/day), so at
~700 input + ~60 output tokens per call the estimated cost is **≈ $81/month**
(≈ ₹7,550) for commentary alone; moderation/Ask add a few dollars depending on
traffic. OpenRouter `openai/gpt-oss-20b` is the cheapest fallback (~$26/month).
Alternatively, run AI in "unavailable" mode for launch ($0) and enable later.

> **AI cost control note:** the current commentary worker generates a call for
> every persisted ball. If a lower AI budget is preferred, launch with
> `AI_PROVIDER` empty (honest unavailable states) or configure a paid-provider
> spend cap in the provider dashboard.

## 3. Cost estimates (USD, INR at ₹92.95/USD, taxes excluded)

Assumed exchange rate: `1 USD = ₹92.951312` (open.er-api.com, 2026-12-27).
Prices are exclusive of GST; Railway/Render bills may add applicable taxes.

| Configuration                                                | Monthly USD        | Monthly INR       | Notes                                                                                                        |
| ------------------------------------------------------------ | ------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| **Railway Hobby — minimal production**                       | **~$8–10**         | **~₹750–930**     | 5 containers (~0.7 GB RAM, ~0.03 vCPU, 2 GB volume, ~5 GB egress) + `$5` Hobby fee with `$5` included usage. |
| **Railway Hobby — more resilient**                           | **~$28–35**        | **~₹2,600–3,250** | API ×2, PostgreSQL HA (3 data nodes), Redis HA, 5 GB volume, 20 GB egress, PITR bucket.                      |
| Railway Pro (optional)                                       | `$20` base + usage | —                 | `$20` included usage, 30-day logs; not required at launch.                                                   |
| Render minimal (3× 0.5c-512MB + PG 1GB + KV 256MB)           | ~$50               | ~₹4,650           | Higher than Railway.                                                                                         |
| Render resilient (3× 1c-2GB + PG 1c-4GB + KV 1GB)            | ~$150              | ~₹13,950          | Higher than Railway.                                                                                         |
| DigitalOcean VPS minimal (4GB/2vCPU + backups + PG + Valkey) | ~$59               | ~₹5,480           | Self-managed Docker/TLS/ops.                                                                                 |
| AI — Gemini 2.5 Flash-Lite (commentary, paid)                | ~$81               | ~₹7,550           | 28,800 calls/day; moderation/Ask extra. Free tier insufficient.                                              |
| AI — OpenRouter GPT-OSS 20B                                  | ~$26               | ~₹2,440           | Cheapest paid fallback.                                                                                      |
| Web Push (VAPID)                                             | $0                 | ₹0                | Keys generated locally.                                                                                      |
| Domain / DNS                                                 | $0                 | ₹0                | Provider-generated `*.up.railway.app` domains; custom domain optional and requires approval.                 |

**Recommended for approval: Railway Hobby (minimal) + Gemini 2.5 Flash-Lite**
≈ **$90–95/month (~₹8,400–8,900)** all-in, or **~$10/month (~₹930)** with AI
disabled at launch. You can set a Railway usage hard limit (e.g. `$15`/month) to
cap compute spend.

## 4. Target topology (Railway, Singapore)

- `web` — `ghcr.io/sengoku69/krikbuzz-live-web:sha-c8a39bcd…` — `BACKEND_URL=http://api.railway.internal:4000` (runtime), public HTTPS domain.
- `api` — `ghcr.io/sengoku69/krikbuzz-live-api:sha-c8a39bcd…` — `WORKERS_ENABLED=false`, `SIMULATOR_AUTOSTART=false`, Pre-Deploy Command `node node_modules/prisma/build/index.js migrate deploy`, public HTTPS + WSS domain.
- `worker` — same API image, command `node apps/server/dist/worker.js`, `WORKERS_ENABLED=true`, `SIMULATOR_AUTOSTART=true`, private only (`WORKER_HEALTH_PORT=4100`).
- `postgres` — Railway PostgreSQL 18 (private, PITR + scheduled backups enabled).
- `redis` — Railway Redis 8 (private).
- Web image built with `NEXT_PUBLIC_WS_URL=wss://<api-host>` and `NEXT_PUBLIC_SITE_URL=https://<web-host>` (GitHub repository Variables before the release run).

## 5. Approval gates (must be granted explicitly)

1. **Railway Hobby subscription (`$5/mo` + usage, suggested hard cap `$15/mo`)** and creation of the project, PostgreSQL, Redis, and three services in Singapore.
2. **AI provider key and spend** (e.g. Gemini pay-as-you-go ~$81/month for commentary) — or approval to launch with AI disabled.
3. **Public production switch** (generated `*.up.railway.app` domains) — and optionally a custom domain/DNS change (not included; requires domain purchase/approval).
4. **Railway token** (`RAILWAY_API_TOKEN`) stored in GitHub `production` environment secrets for the manual deploy workflow, and the `production` environment with required reviewers.

## 6. Remaining work once approved

1. Provision Railway project/services and set variables/secrets (`docs/PRODUCTION_RUNBOOK.md` §3–§4).
2. Run migrations via the API pre-deploy command; provision admin via seed with a one-time password from the secret manager.
3. Deploy API → worker → web (manual protected GitHub workflow `deploy-railway.yml`).
4. Enable PITR + backup schedules; run an isolated restore drill.
5. Run production smoke tests (auth, live WS, predictions, chat/moderation, Ask/commentary, PWA, push, metrics protection) and a controlled 50-client realtime test.
6. Create annotated release tag `v1.0.1` on the verified commit and a GitHub Release with image SHAs and test results (only after deployment succeeds).
