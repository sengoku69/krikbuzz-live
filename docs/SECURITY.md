# Krikbuzz Live — Security Review (Phase 7)

This review covers the complete application (Phases 1–7). It records what was
verified in code, what was exercised by tests, and what remains a limitation or
operational responsibility. No findings were left unaddressed in code; items
marked **Operational** require configuration in the deployment environment.

---

## 1. Summary of findings

| Area                        | Status                                | Notes                                                                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password storage            | ✅ Verified                           | bcryptjs cost 12 (`apps/server/src/modules/auth/password.service.ts`); hashes never returned (`toPublicUser` strips them)                                                                                                                                                              |
| JWT                         | ✅ Verified                           | HS256, issuer `krikbuzz-live`, audience `krikbuzz-web`, expiry `JWT_EXPIRES_IN` (default 7d), secret ≥ 32 chars enforced at boot                                                                                                                                                       |
| Session cookies             | ✅ Verified                           | HttpOnly, `SameSite=Lax`, `Secure` via `AUTH_COOKIE_SECURE=true`, path `/`; no token in localStorage                                                                                                                                                                                   |
| Logout                      | ⚠️ Limitation                         | Clears the cookie; stateless JWT is not server-side revoked (a stolen bearer token stays valid until expiry). Short `JWT_EXPIRES_IN` mitigates; see §3                                                                                                                                 |
| Role separation (FAN/ADMIN) | ✅ Verified                           | Signup always creates `FAN`; `requireAuth` / `requireRole` server-side on every protected route; admin only via seed                                                                                                                                                                   |
| Privilege escalation        | ✅ Verified                           | `role` in signup/login bodies is ignored (Zod strips unknown keys); contract tests assert FAN → 403 on admin routes                                                                                                                                                                    |
| CORS                        | ✅ Verified                           | Explicit allow-list with credentials; unknown origins refused                                                                                                                                                                                                                          |
| Security headers            | ✅ Verified                           | Helmet (`x-powered-by` disabled, HSTS, nosniff, frameguard, COOP/CORP); Next.js `poweredByHeader: false`                                                                                                                                                                               |
| CSRF                        | ✅ Verified (SameSite=Lax)            | Cookie auth is `SameSite=Lax`; mutating routes are JSON `POST/PATCH/PUT`; cross-site form posts cannot send `application/json` without a CORS preflight (refused)                                                                                                                      |
| Input validation            | ✅ Verified                           | Zod on every body/query/param (`packages/shared/schemas`), JSON body capped (`JSON_BODY_LIMIT`, default 100 KB)                                                                                                                                                                        |
| Rate limiting               | ✅ Verified                           | In-memory per-IP general API (3000/min) and auth (300/15 min); Redis Lua sliding window for chat (5/10 s) and Ask (10/60 s), fail-closed 503 if Redis is down; predictions guarded per IP and by the Match row lock                                                                    |
| Error responses             | ✅ Verified                           | `AppError` taxonomy; unknown errors → generic 500 without stack traces; no internal details leaked                                                                                                                                                                                     |
| WebSocket security          | ✅ Verified                           | Origin allow-list against `CORS_ORIGINS`; URL/param validation (`matchId` pattern, `since` integer, URL length cap); `maxPayload` 16 KB; read-only feed (no admin commands over the socket); heartbeat sweep; slow-consumer close; per-connection message rate limit                   |
| Database                    | ✅ Verified in code / **Operational** | Prisma parameterised queries only; row locks (`SELECT … FOR UPDATE`), advisory lock; unique constraints. Production must use least-privilege DB user + TLS (`sslmode=require`) and a private network                                                                                   |
| AI security                 | ✅ Verified                           | No credentials in prompts; untrusted question/message wrapped in tags and escaped; strict Zod output parsing; Ask sources validated against evidence sections; insufficient-data exact answer; provider timeouts + bounded retries; no SQL execution from AI; no PII sent to providers |
| AI cost/abuse control       | ✅ Verified                           | Ask 10 questions/60 s per user (Redis); chat 5/10 s per user; moderation fails closed; commentary/summary jobs bounded per pass and retry-capped                                                                                                                                       |
| Push notifications          | ✅ Verified                           | Opt-in only (permission requested from a click); endpoint must be HTTPS; subscriptions owned by the authenticated fan; VAPID private key server-side only; `GET /api/push/config` exposes only the public key; payload text resolved from persisted rows                               |
| Secrets in repository       | ✅ Verified                           | `.env` gitignored and never committed (history scan clean); `.env.example` placeholders only; no keys/tokens/private keys in tracked files                                                                                                                                             |
| Dependency vulnerabilities  | ✅ Verified                           | `npm audit` → **0 vulnerabilities** (all and production-only)                                                                                                                                                                                                                          |
| Logging                     | ✅ Verified                           | pino with redaction of `authorization`, `cookie`, `password`, `passwordHash`, `token`; structured JSON in production; health/metrics excluded from access logs where appropriate                                                                                                       |
| Metrics endpoint            | ✅ Verified                           | Low-cardinality route labels only (unmatched → `unmatched`); optional bearer `METRICS_TOKEN`; never returns secrets or user data; disable with `METRICS_ENABLED=false`                                                                                                                 |
| Admin overview              | ✅ Verified                           | ADMIN only; real counts and provider/model names only — never API keys                                                                                                                                                                                                                 |
| PWA service worker          | ✅ Verified                           | Never intercepts or caches `/api/*`; only static assets and the `/offline` fallback; no authenticated responses cached                                                                                                                                                                 |
| Voice features              | ✅ Verified                           | No recordings stored or uploaded; recognition starts only on explicit click; transcript goes through the same grounded `/ask` endpoint                                                                                                                                                 |

---

## 2. Detailed verification

### 2.1 Authentication and authorization

| Control                   | Implementation                                                                                 | Test evidence                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Signup role forced to FAN | `auth.service.ts` `signup()` hardcodes `role: 'FAN'`                                           | `tests/contract/auth.contract.test.ts` (role field ignored)                              |
| Duplicate email           | `409 CONFLICT` via unique index                                                                | `auth.contract.test.ts`                                                                  |
| Uniform login error       | `401 Invalid email or password` for unknown email and wrong password                           | `auth.contract.test.ts`                                                                  |
| Expired / forged token    | `verifyAccessToken` checks signature, issuer, audience, exp                                    | `auth.contract.test.ts`                                                                  |
| Bearer and cookie auth    | `attachUser` accepts both                                                                      | `auth.contract.test.ts`                                                                  |
| Cookie flags              | `setSessionCookie` HttpOnly + SameSite=Lax + Secure (env)                                      | code review + `auth.contract.test.ts`                                                    |
| Admin-only routes         | `requireRole('ADMIN')` on `GET /api/admin/overview`, `POST /api/matches/:id/simulate`          | `matches.contract.test.ts`, `balls.contract.test.ts`, e2e Workflow F                     |
| FAN-only routes           | `requireRole('FAN')` on predictions POST, chat POST, ask POST, push subscribe/preferences/test | `predictions.contract.test.ts`, `chat-ai.contract.test.ts`, `phase7.integration.test.ts` |
| Unauthenticated access    | `requireAuth` → 401                                                                            | contract tests for each protected route                                                  |
| WebSocket is read-only    | `onClientMessage` rejects anything but `ping`/`client_pong` with `READ_ONLY` error             | `tests/unit/websocket.unit.test.ts`, `tests/integration/websocket.integration.test.ts`   |

### 2.2 HTTP and browser security

- **Helmet** sets HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options`,
  COOP/CORP and referrer policy on API responses. CSP is disabled on the API
  (it serves JSON, not HTML); the Next.js web app controls its own HTML headers.
- **CORS** (`app.ts`): allows requests without `Origin` (non-browser clients)
  and exact origins in `CORS_ORIGINS`; `credentials: true`; all other origins
  receive no CORS headers.
- **CSRF**: browser auth uses an HttpOnly `SameSite=Lax` cookie. State-changing
  endpoints are JSON-only `POST`/`PATCH`/`PUT`, which cross-origin HTML forms
  cannot send without a CORS preflight that the API refuses for unknown
  origins. The Bearer-token path is immune by design.
- **Body limits**: `express.json({ limit: env.JSON_BODY_LIMIT })` (100 KB
  default); WebSocket `maxPayload: 16 * 1024`.
- **Rate limits**: see §1. Business limits are Redis-distributed (atomic Lua
  script in `apps/server/src/lib/redis-commands.ts`) so they hold across API
  instances. They fail closed (`503 REDIS_UNAVAILABLE`) if Redis is down.
- **`trust proxy`**: configurable (`TRUST_PROXY`, default 1) so per-IP limits
  and logs use the client IP from a single trusted reverse proxy. Set it to the
  actual number of proxies; do not set it higher than the real hop count.
- **Health endpoints**: `GET /api/health` returns exactly `{"status":"ok"}` and
  `GET /api/health/ready` returns dependency states and client counts — no
  connection strings, hostnames, versions or credentials.

### 2.3 WebSocket

- Upgrade validation (`websocket.validation.ts`): path `/ws`, `matchId`
  matches `^[A-Za-z0-9_-]{1,64}$`, `since` non-negative integer, URL ≤ 2048
  chars, `Origin` (when present) must be in `CORS_ORIGINS`.
- Match existence is checked before the handshake completes (404 otherwise).
- Read-only channel: the only accepted client messages are `ping` and
  `client_pong`; any other message gets `{type:"error",code:"READ_ONLY"}` and a
  per-connection 30 messages/minute cap.
- Heartbeats: protocol `ping` + application `ping` every 30 s; connections that
  miss a pong are terminated. Slow consumers (> 1 MB buffered) are closed with 1013.
- Subscription isolation: each client is registered against exactly one
  `matchId` and only receives events for that match.
- No administrative action is reachable over the socket (simulate/pause/step
  remain REST + ADMIN-only).

### 2.4 AI security

- **Prompt isolation**: moderation messages, Ask questions and history are
  wrapped in tags with closing-tag sequences stripped; the system prompts state
  that this data is untrusted. Commentary/summary inputs are structured JSON
  derived only from persisted rows.
- **Output validation**: every AI response is parsed with Zod
  (`ai.schemas.ts`); malformed output throws `AIInvalidResponseError` and is
  retried/treated as unavailable — never shown raw.
- **Grounding**: Ask sources are filtered to the known evidence section names;
  an answer containing the insufficient-data sentence is forced to
  `grounded: false` with no sources. Summaries are generated only from
  `buildInningsSummaryEvidence` (persisted `Innings`/`Ball` rows).
- **No data exfiltration**: prompts contain only match evidence (team/player
  names, scores, ball outcomes) and the user's own question/message; no
  passwords, tokens, emails, user ids or other users' data are included.
- **Provider hardening**: per-attempt timeout (`AI_TIMEOUT_MS`), bounded
  attempts (`AI_MAX_RETRIES`), bounded output tokens, no arbitrary URLs
  (base URL is operator-configured), `mock` provider rejected in production.
- **Fail closed**: moderation and Ask return 503 when no provider is configured
  or the provider fails; chat messages are never persisted/broadcast without an
  approval decision.

### 2.5 Push notifications and PWA

- **Consent**: `Notification.requestPermission()` is only called inside the
  "Enable on this device" click handler (`usePushNotifications.enable`). The
  e2e test asserts no permission request happens on page load.
- **Subscription ownership**: `POST /api/push/subscribe` requires a FAN session
  and associates the endpoint with the caller; `unsubscribe` deletes only rows
  owned by the caller. Re-subscribing the same endpoint on another account
  re-assigns ownership (single-browser case) and increments a metric.
- **Validation**: endpoint must be `https://` (or loopback for dev), max 2048
  chars; keys length-checked; preferences are booleans only.
- **Keys**: VAPID public key is returned by `GET /api/push/config`; the private
  key is only read in `notifications.config.ts` and never logged or returned.
- **Worker safety**: dispatch is asynchronous via the durable `NotificationJob`
  outbox; failures retry then mark `FAILED`; expired subscriptions (404/410)
  and repeatedly failing ones are removed. Push failures never touch scoring or
  ball processing.
- **Service worker**: `/api/*` requests bypass the SW entirely (never cached);
  only static assets and the `/offline` fallback are cached. Auth responses and
  live scores are never served from cache as if current.

### 2.6 Database and Redis

- **SQL injection**: all queries go through Prisma or tagged-template
  `$queryRaw` with parameter binding (`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`).
  No string-interpolated SQL exists in the codebase.
- **Concurrency**: `Match` row lock serialises ball processing and prediction
  submission; advisory lock (`pg_try_advisory_lock`) keeps one simulator leader;
  unique constraints back every business rule (one prediction per user/innings/over,
  one commentary per ball, one summary per innings, dedupe keys on notification jobs).
- **Least privilege (Operational)**: the production DB user needs only
  `SELECT/INSERT/UPDATE/DELETE` on the application schema (plus `REFERENCES`/
  DDL for migrations via a separate migration role if desired). Do not use the
  PostgreSQL superuser as `DATABASE_URL`. The local dev cluster is for
  development only.
- **Transport (Operational)**: managed PostgreSQL and Redis should require TLS
  (`sslmode=require` / `rediss://`); the node-redis and pg clients honour it.
- **Redis**: no secrets stored; keys are namespaced (`krikbuzz:chat:rate:<userId>`,
  `krikbuzz:ask:rate:<userId>`); if a managed Redis requires auth use
  `redis://:password@host:port` or `rediss://`.

### 2.7 Dependencies

`npm audit` (2026-12-27):

| Scope                                  | Result                    |
| -------------------------------------- | ------------------------- |
| All dependencies                       | `found 0 vulnerabilities` |
| Production dependencies (`--omit=dev`) | `found 0 vulnerabilities` |

Scoped overrides in the root `package.json` pin two Prisma CLI tooling
transitive dependencies (`prisma > mysql2` → 3.27.0, `@prisma/config > effect` →
3.22.6) without changing major versions. New in Phase 7: `web-push@4.0.0` and
`@types/web-push@3.6.4` (dev), both clean.

---

## 3. Remaining limitations and operational responsibilities

| Item                                                      | Severity         | Mitigation / recommendation                                                                                                                                                                                                                                |
| --------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **JWT logout is client-side only**                        | Low              | Logout clears the cookie but a copied token remains valid until `JWT_EXPIRES_IN`. Use a short expiry (e.g. `1h`–`24h`) in production, and rotate `JWT_SECRET` to invalidate all sessions in an incident. A token denylist in Redis is a future enhancement |
| **Per-IP limiters are in-memory**                         | Low              | The 3000/min API and 300/15 min auth limiters are per API instance. Business limits (chat/ask/predictions) are Redis-distributed. Behind multiple instances, move the general/auth limiters to Redis or a gateway/WAF if strict enforcement is needed      |
| **No email verification / password reset**                | Info             | Out of scope for the assignment; accounts are created and used immediately                                                                                                                                                                                 |
| **Rate-limit window resets on Redis restart**             | Info             | A Redis flush resets sliding windows; not a security boundary breach                                                                                                                                                                                       |
| **Metrics endpoint public when `METRICS_TOKEN` is empty** | Medium if public | Set `METRICS_TOKEN` or block `/api/metrics` at the reverse proxy; the endpoint never exposes secrets but reveals operational counts                                                                                                                        |
| **HSTS/CSP at the edge**                                  | Operational      | The API sends HSTS via Helmet; the Next.js HTML should get a CSP at the reverse proxy/CDN. `poweredByHeader` is disabled                                                                                                                                   |
| **Demo match is simulated**                               | Info             | Clearly labelled `Demo · simulated feed` in the UI; never presented as a real fixture                                                                                                                                                                      |
| **Admin password in seed env**                            | Operational      | `ADMIN_PASSWORD` is read only from the environment by `npm run db:seed`, never stored. Rotate it after provisioning if it was shared                                                                                                                       |
| **Database backups contain PII**                          | Operational      | Encrypt backup storage at rest and restrict access (see `docs/DISASTER_RECOVERY.md`)                                                                                                                                                                       |
| **AI provider data processing**                           | Operational      | Match evidence (public player names and scores) and fan messages/questions are sent to the configured AI provider. Choose a provider and plan whose data policy fits your requirements; moderation/Ask fail closed when no provider is set                 |

---

## 4. Security checklist

- [x] Passwords hashed with bcrypt (cost 12); never logged or returned
- [x] JWT validated (signature, issuer, audience, expiry); secret length enforced
- [x] Cookies HttpOnly + SameSite=Lax + Secure in production
- [x] FAN/ADMIN enforced server-side; no privilege escalation via signup
- [x] CORS allow-list; CSRF covered by SameSite + JSON-only mutations
- [x] Zod validation on every input; body size limited
- [x] Rate limiting for auth, API, chat, ask, predictions (Redis-distributed business limits)
- [x] WebSocket origin allow-list, validation, payload cap, heartbeat, read-only, isolation
- [x] AI prompt-injection isolation, strict output validation, grounding, fail-closed
- [x] Push opt-in, ownership checks, HTTPS endpoints, VAPID private key server-side
- [x] PWA service worker never caches API responses or auth data
- [x] No secrets in the repository or git history; `.env` gitignored
- [x] `npm audit` clean; no major upgrades without verification
- [x] Generic error responses; structured logs with secret redaction
- [x] Backup/restore drill executed in an isolated database
