# Krikbuzz Live — API Contract

Base URL (local): `http://localhost:4000`. Through the web app: `http://localhost:3000/api/*` (Next.js proxy).

## Conventions

- Request/response bodies are JSON (`Content-Type: application/json`).
- Authentication accepts **either** `Authorization: Bearer <token>` **or** the HttpOnly session cookie set by `/api/auth/login` and `/api/auth/signup`.
- Errors use the shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [{ "path": "email", "message": "Enter a valid email address" }]
  }
}
```

| Code                   | HTTP | Meaning                                                         |
| ---------------------- | ---- | --------------------------------------------------------------- |
| `VALIDATION_ERROR`     | 400  | Request body/query failed Zod validation                        |
| `BAD_REQUEST`          | 400  | Malformed JSON                                                  |
| `UNAUTHORIZED`         | 401  | Missing, invalid or expired token                               |
| `FORBIDDEN`            | 403  | Authenticated but not allowed (e.g. FAN calling an ADMIN route) |
| `NOT_FOUND`            | 404  | Resource does not exist                                         |
| `CONFLICT`             | 409  | Duplicate resource (e.g. email already registered)              |
| `UNPROCESSABLE_ENTITY` | 422  | Semantically rejected (e.g. blocked chat message)               |
| `RATE_LIMITED`         | 429  | Too many requests                                               |
| `NOT_IMPLEMENTED`      | 501  | Endpoint reserved for a later phase                             |
| `INTERNAL_ERROR`       | 500  | Unexpected server error                                         |

## Implemented in Phase 1

### `GET /api/health`

Public liveness check. Returns exactly:

```json
{ "status": "ok" }
```

Returns `503 { "status": "error" }` if the database is unreachable.

### `POST /api/auth/signup`

Request:

```json
{
  "name": "Demo User",
  "email": "user@example.com",
  "password": "SecurePassword123"
}
```

Validation: name 2–80 chars; valid email (lower-cased); password 8–128 chars with at least one letter and one number. Any `role` field in the body is ignored — signup always creates a `FAN`.

Response `201`:

```json
{
  "token": "<jwt>",
  "user": {
    "id": "cuid",
    "name": "Demo User",
    "email": "user@example.com",
    "role": "FAN"
  }
}
```

Also sets an HttpOnly `SameSite=Lax` cookie named `AUTH_COOKIE_NAME` (default `krikbuzz_session`).

Errors: `400 VALIDATION_ERROR`, `409 CONFLICT` (email already registered), `429 RATE_LIMITED`.

### `POST /api/auth/login`

Request:

```json
{ "email": "user@example.com", "password": "SecurePassword123" }
```

Response `200`: same shape as signup (`token` + `user`), sets the session cookie.

Errors: `400 VALIDATION_ERROR`, `401 UNAUTHORIZED` (`Invalid email or password` for both unknown email and wrong password), `429 RATE_LIMITED`.

### `POST /api/auth/logout`

Clears the session cookie. Response `204` (no body).

### `GET /api/auth/me`

Requires authentication. Response `200`:

```json
{ "user": { "id": "...", "name": "...", "email": "...", "role": "FAN" } }
```

Errors: `401 UNAUTHORIZED`.

### `GET /api/matches`

Public. Response `200`:

```json
{
  "matches": [
    {
      "id": "demo",
      "title": "Mumbai Strikers vs Chennai Chargers — Demo Match",
      "venue": "Demo Stadium",
      "status": "UPCOMING",
      "homeTeam": {
        "id": "...",
        "name": "Mumbai Strikers",
        "shortName": "MUM",
        "primaryColor": "#54B8E8"
      },
      "awayTeam": {
        "id": "...",
        "name": "Chennai Chargers",
        "shortName": "CHE",
        "primaryColor": "#F59E0B"
      },
      "currentInnings": 0,
      "currentScore": 0,
      "wickets": 0,
      "legalBalls": 0,
      "sequence": 0,
      "startedAt": null,
      "completedAt": null,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z",
      "innings": []
    }
  ]
}
```

Ordered `LIVE` → `UPCOMING` → `COMPLETED`.

### `GET /api/matches/:id`

Public. Response `200`: `{ "match": MatchSummary }` (same shape as an element above). `404 NOT_FOUND` for an unknown id.

### `GET /api/admin/overview`

Requires `ADMIN` role. Response `200`:

```json
{
  "overview": {
    "users": { "total": 3, "fans": 2, "admins": 1 },
    "matches": { "total": 1, "live": 0 },
    "events": { "balls": 0, "predictions": 0, "chatMessages": 0 },
    "realtime": { "connectedClients": 0, "websocketEnabled": false }
  }
}
```

Errors: `401 UNAUTHORIZED`, `403 FORBIDDEN` for FAN.

## Reserved for later phases (contract fixed, currently `501 NOT_IMPLEMENTED`) — chat & ask are implemented in Phase 5 below

These routes are already mounted at their final paths and enforce authentication/roles, but honestly return `501 { "error": { "code": "NOT_IMPLEMENTED", "message": "... planned for Phase N ..." } }` until implemented.

### `GET /api/matches/:id/balls?since=:seq` — Phase 2

Public. Returns persisted balls with `sequence > since`, ordered ascending:

```json
{
  "matchId": "demo",
  "balls": [
    {
      "id": "...",
      "matchId": "demo",
      "inningsId": "...",
      "sequence": 1,
      "overNumber": 1,
      "deliveryNumber": 1,
      "battingRuns": 4,
      "extras": 0,
      "totalRuns": 4,
      "isLegal": true,
      "extraType": null,
      "wicketType": null,
      "strikerId": null,
      "nonStrikerId": null,
      "bowlerId": null,
      "dismissedBatterId": null,
      "createdAt": "..."
    }
  ],
  "lastSequence": 1
}
```

### WebSocket `/ws?matchId=:id&since=:seq` — Phase 3

Native WebSocket (not Socket.IO). On connect, replays balls with `seq > since`, then streams live events:

```json
{
  "type": "ball",
  "seq": 1,
  "ball": { "...": "same Ball shape as above" }
}
```

`seq` is strictly increasing per match. Other event types: `subscribed`, `error`, `pong`.

## Predictions and leaderboard (Phase 4 — implemented)

### `POST /api/matches/:id/predictions`

Requires authentication and the `FAN` role (`401` anonymous, `403` ADMIN). The user identity always comes from the session/JWT — `userId` and `points` in the body are ignored.

Request body (exact field names):

```json
{ "innings": 1, "over": 10, "bucket": "6-10" }
```

Buckets (wire values): `"0-5"`, `"6-10"`, `"11+"`. En-dash forms (`"0–5"`) are normalised to the same buckets.

**Timing rules**

- A fan can only predict the **next unstarted over** of the **current active innings**.
- An over starts with its first persisted delivery — including a wide or no-ball (the next over is derived from persisted `Ball.overNumber`, not `legalBalls / 6`).
- Predictions lock when that first ball commits. The prediction transaction and ball-processing transaction take the same `SELECT ... FOR UPDATE` row lock on the match, so submission and the first ball are strictly serialised.
- One prediction per user per innings per over (database unique constraint `(userId, inningsId, overNumber)`); duplicate submissions never overwrite the original.

Successful response `201`:

```json
{
  "prediction": {
    "id": "...",
    "matchId": "demo",
    "inningsId": "...",
    "cycleNumber": 1,
    "innings": 1,
    "over": 10,
    "inningsNumber": 1,
    "overNumber": 10,
    "bucket": "6-10",
    "status": "PENDING",
    "points": 0,
    "actualRuns": null,
    "actualBucket": null,
    "submittedAt": "...",
    "scoredAt": null
  }
}
```

Errors:

| HTTP | Code                        | When                                                                                          |
| ---- | --------------------------- | --------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`          | Malformed body / missing fields                                                               |
| 401  | `UNAUTHORIZED`              | No valid token or cookie                                                                      |
| 403  | `FORBIDDEN`                 | ADMIN or other non-FAN role                                                                   |
| 404  | `MATCH_NOT_FOUND`           | Unknown match                                                                                 |
| 409  | `PREDICTION_WINDOW_CLOSED`  | Match not started / not live / innings finished                                               |
| 409  | `INNINGS_NOT_ACTIVE`        | Requested innings is not the current active innings                                           |
| 409  | `PREDICTION_LOCKED`         | Target over has already started                                                               |
| 409  | `PREDICTION_ALREADY_EXISTS` | User already predicted this innings/over                                                      |
| 422  | `INVALID_PREDICTION`        | Invalid bucket, non-positive innings/over, or a future over other than the next unstarted one |
| 429  | `RATE_LIMITED`              | Prediction submission rate limit (120/min per IP)                                             |

**Scoring** (automatic, transactional with the ball that completes the over):

- Actual over runs = sum of `totalRuns` of every persisted delivery in that innings/over (batter runs, wide/no-ball penalties, byes, leg-byes).
- The over is scored when its 6th legal ball is bowled **or** the innings ends earlier (all out, target reached, final delivery) — the partial final over is scored from its deliveries.
- Exact bucket **10 points**; adjacent bucket **3 points** (`0–5 ↔ 6–10 ↔ 11+`); non-adjacent **0**.
- Status transitions `PENDING → SCORED` exactly once (conditional update inside the transaction). Pending predictions for overs that are never bowled because the innings ended are marked `VOID` (0 points). A periodic idempotent reconciliation re-scores any pending prediction attached to an already-completed over.
- History is preserved across innings and repeated demo cycles.

### `GET /api/matches/:id/predictions`

Requires authentication. Returns the user's prediction state for the match:

```json
{
  "matchId": "demo",
  "matchStatus": "LIVE",
  "window": { "open": true, "status": "OPEN", "reason": null },
  "target": {
    "inningsId": "...",
    "inningsNumber": 1,
    "cycleNumber": 1,
    "currentOver": 9,
    "nextOver": 10,
    "score": 85,
    "wickets": 2,
    "legalBalls": 54
  },
  "predictions": ["PredictionView, newest first, max 200"],
  "stats": {
    "totalPredictions": 3,
    "scoredPredictions": 2,
    "pendingPredictions": 1,
    "exactPredictions": 1,
    "adjacentPredictions": 1,
    "incorrectPredictions": 0,
    "totalPoints": 13,
    "accuracy": 50
  }
}
```

`window.status` is one of `OPEN`, `NOT_STARTED`, `INNINGS_COMPLETE`, `NO_ACTIVE_INNINGS`. Accuracy = exact ÷ scored × 100 (pending excluded; 0 when nothing is scored).

### `GET /api/matches/:id/leaderboard`

Public. Aggregates `SCORED` predictions across **all innings and cycles** of the match.

```json
{
  "matchId": "demo",
  "leaderboard": [
    {
      "rank": 1,
      "userId": "...",
      "name": "Demo User",
      "points": 23,
      "exactPredictions": 2,
      "adjacentPredictions": 1,
      "totalPredictions": 4
    }
  ],
  "generatedAt": "2026-01-01T00:00:00.000Z"
}
```

- `totalPredictions` counts scored predictions (pending/void excluded).
- Ranking: points desc → exact desc → adjacent desc → earliest achievement of the tied score → `userId` ascending (deterministic). Standard competition ranking (1, 1, 3).
- Only public fields are returned (no email/password/auth data). `404 MATCH_NOT_FOUND` for an unknown match.

### `POST /api/matches/:id/chat` — Phase 5

Requires authentication. Request `{ "message": "What a shot!" }`. Rate limit 5 messages per 10 seconds (`429`). AI moderation blocks abusive messages with `422 UNPROCESSABLE_ENTITY`; permitted messages are stored and broadcast in real time.

### `POST /api/matches/:id/ask` — Phase 5

Request `{ "question": "How many runs did the top scorer make?" }`. Response:

```json
{
  "matchId": "demo",
  "question": "...",
  "answer": "...",
  "grounded": true,
  "sources": ["balls", "innings"]
}
```

Answers are built only from persisted match data; unanswerable questions are refused (`grounded: false`).

### `POST /api/matches/:id/simulate` — Phase 2

Requires `ADMIN` role (FAN → `403`). Starts/stops the always-running demo match (`id: demo`), emitting at least one ball every three seconds (configurable via `SIMULATION_INTERVAL_MS`). Response: `{ "matchId": "demo", "running": true, "intervalMs": 3000 }`.

## Implemented in Phase 2

### `GET /api/matches/:id/balls?since=:seq&limit=:n`

Public ball history. Returns committed balls with `sequence > since`, ascending.

Query:

- `since` — non-negative integer, default `0`. Negative / non-integer / malformed values → `400 VALIDATION_ERROR`.
- `limit` — 1–500, default `100`. Used for pagination.

Response `200`:

```json
{
  "matchId": "demo",
  "balls": [
    {
      "id": "...",
      "matchId": "demo",
      "inningsId": "...",
      "sequence": 1,
      "cycleNumber": 1,
      "overNumber": 1,
      "deliveryNumber": 1,
      "battingRuns": 4,
      "extras": 0,
      "totalRuns": 4,
      "isLegal": true,
      "extraType": null,
      "wicketType": null,
      "strikerId": "...",
      "nonStrikerId": "...",
      "bowlerId": "...",
      "dismissedBatterId": null,
      "label": "4",
      "createdAt": "..."
    }
  ],
  "lastSequence": 1,
  "hasMore": false
}
```

- `lastSequence` is the sequence of the last returned ball (or `since` when empty).
- `hasMore` is true when more balls exist beyond `limit` — pass `since=lastSequence` to continue.
- `404 NOT_FOUND` for an unknown match.

### `POST /api/matches/:id/simulate`

Requires authentication **and** the `ADMIN` role. Unauthenticated → `401`; `FAN` → `403`.

Request body:

```json
{ "action": "step" | "pause" | "resume" | "status" }
```

- `step` — process one delivery immediately (shared transaction pipeline, never overlaps automatic delivery).
- `pause` — pause automatic delivery generation.
- `resume` — resume automatic delivery and produce one delivery promptly.
- `status` — inspect simulator state without producing a ball.

Response `200`:

```json
{
  "matchId": "demo",
  "action": "step",
  "simulator": {
    "running": true,
    "paused": false,
    "intervalMs": 3000,
    "lastBallAt": "2026-01-01T00:00:00.000Z",
    "lastSequence": 42
  },
  "ball": { "...": "BallEvent or null" }
}
```

Errors: `400 VALIDATION_ERROR` (invalid action), `404 NOT_FOUND` (unknown / non-demo match), `503 SERVICE_UNAVAILABLE` (no simulator worker in this process).

### Match payload additions (Phase 2)

`GET /api/matches` and `GET /api/matches/:id` now also return:

- `cycleNumber` — 1-based match cycle; increments each time the demo match completes and loops.
- `result` — last completed cycle's result (`CHASING_WON | DEFENDING_WON | TIE`) or `null`.
- `runsRequired`, `ballsRemaining` — chase context for the second innings.
- `batting: { striker, nonStriker }` — runs/balls/4s/6s derived from persisted balls.
- `bowler` — overs/runs/wickets/maidens derived from persisted balls.
- `recentBalls` — last six deliveries of the current cycle.
- `simulator: { running, paused, intervalMs, lastBallAt, lastSequence }`.
- `innings[]` contains only the current cycle's innings; each includes `id`, `cycleNumber`, `status`, `startedAt`, `completedAt`.

### WebSocket `/ws?matchId=:id&since=:seq`

Native WebSocket — implemented in Phase 3 (documented in the WebSocket section of this file).

## WebSocket realtime feed (Phase 3)

### `GET (Upgrade) /ws?matchId=:id&since=:seq`

Native WebSocket (the `ws` library — **not** Socket.IO), attached to the same HTTP server as the REST API.

Query parameters:

- `matchId` — required; 1–64 characters `[A-Za-z0-9_-]`.
- `since` — optional non-negative integer, default `0`; the last sequence the client already has.

Rejected upgrades (HTTP status before the handshake):

- `400` — missing/invalid `matchId` or invalid `since` (negative, non-integer, malformed).
- `403` — browser `Origin` header not in `CORS_ORIGINS` (non-browser clients send no Origin and are allowed).
- `404` — unknown match or unknown path.
- `414` — URL longer than 2048 characters.

### Server → client messages

**Ball event** (the assignment's exact envelope, sent only after the database transaction commits):

```json
{
  "type": "ball",
  "seq": 42,
  "ball": {
    "id": "...",
    "matchId": "demo",
    "sequence": 42,
    "overNumber": 7,
    "deliveryNumber": 1,
    "label": "4",
    "...": "full persisted BallEvent"
  }
}
```

`seq` equals `ball.sequence` and is strictly increasing per match across innings and cycles.

**Replay notice** — sent before missed balls are replayed on reconnect:

```json
{ "type": "replay", "matchId": "demo", "count": 5, "from": 101, "to": 105 }
```

**Subscribed** — sent once the connection is synchronised (and again when the degraded flag changes):

```json
{ "type": "subscribed", "matchId": "demo", "since": 100, "highWater": 105, "degraded": false }
```

**Error** — non-fatal protocol/abuse errors:

```json
{ "type": "error", "code": "READ_ONLY", "message": "The ball feed is read-only" }
```

**Ping** — server heartbeat (clients may reply `{"type":"client_pong"}`; standard WebSocket pong frames are also used):

```json
{ "type": "ping", "ts": 1767225600000 }
```

### Client → server messages

The feed is **read-only**. The only accepted client messages are `{"type":"client_pong"}` and `{"type":"ping"}` (answered with `{"type":"pong","ts":...}`). Any other message returns `{ "type": "error", "code": "READ_ONLY" }` and is never treated as a cricket event. Simulator commands remain on the ADMIN-protected REST endpoint.

### Reconnection and replay

A client that disconnects with last sequence `100` reconnects to `/ws?matchId=demo&since=100` and receives balls `101, 102, …` in ascending order (in bounded database batches), followed by `subscribed`, and only then live events. Duplicates are discarded; sequence gaps are filled from PostgreSQL before later balls are sent.

### Redis Pub/Sub

- Channel per match: `krikbuzz:match:{matchId}:balls`.
- Publisher connection: used by the worker after commit.
- Subscriber connection: one per API instance, pattern-subscribed to `krikbuzz:match:*:balls`.
- Payload: the same `{ type: "ball", seq, ball }` JSON.
- Redis is a realtime transport only — PostgreSQL is the source of truth and is used for replay, gap recovery and periodic reconciliation.

### `GET /api/health/ready`

Readiness diagnostics (no credentials exposed):

```json
{
  "status": "ok",
  "checks": {
    "database": "ok",
    "redisPublisher": "ok",
    "redisSubscriber": "ok",
    "websocket": "ok",
    "simulator": "ok"
  },
  "realtime": { "connectedClients": 2, "subscribedClients": 2, "degraded": false }
}
```

`status` is `degraded` when Redis is unreachable and `down` (HTTP 503) when PostgreSQL is unreachable. `checks.simulator` is `ok` on the single worker instance and `unavailable` on stand-by instances.

### `GET /api/admin/overview` realtime fields

`overview.realtime` reports `{ connectedClients, subscribedClients, websocketEnabled, redisPublisherReady, redisSubscriberReady, redisConnected, degraded }`. The admin overview also includes `overview.commentary` (`counts: { pending, processing, completed, failed }`, `oldestOpen`, `lastFailure`, `lastCompleted`) and `overview.ai` (`{ configured, provider, model }`). All values are read live from the database, WebSocket hub and AI registry — nothing is hardcoded.

## Fan chat, AI commentary and Ask the Match (Phase 5 — implemented)

### Error codes added in Phase 5

| HTTP | `error.code`             | When                                                                                        |
| ---- | ------------------------ | ------------------------------------------------------------------------------------------- |
| 422  | `MESSAGE_REJECTED`       | AI moderation classified the chat message as abusive / prohibited (not persisted, not sent) |
| 429  | `CHAT_RATE_LIMITED`      | Fan exceeded 5 messages per 10 seconds (per user, Redis distributed); `Retry-After` header  |
| 429  | `AI_RATE_LIMITED`        | Fan exceeded 10 Ask questions per 60 seconds (per user, Redis distributed); `Retry-After`   |
| 503  | `MODERATION_UNAVAILABLE` | No AI provider configured or the provider errored — moderation fails closed                 |
| 503  | `AI_UNAVAILABLE`         | Ask the Match: provider missing / failed / returned an ungrounded answer                    |
| 503  | `REDIS_UNAVAILABLE`      | Redis-backed rate limiter unreachable (chat / ask / predictions fail closed)                |
| 400  | `INVALID_CURSOR`         | `GET .../chat?before=` cursor does not exist or is not an approved message of this match    |

Rate-limited responses include both a `Retry-After` HTTP header and `error.retryAfterSeconds` in the JSON body.

### `POST /api/matches/:id/chat` — FAN only

Body: `{ "message": "What a fantastic six!" }` (1–500 characters, trimmed).

Processing order: authenticated FAN → Zod validation → Redis sliding-window rate limit (5 / 10 s per user) → AI moderation (fail closed) → persist `APPROVED` → publish `{ "type": "chat", "message": ChatMessageView }` on Redis channel `krikbuzz:match:{matchId}:chat` → respond. Rejected messages are never persisted or broadcast.

`201 Created`:

```json
{
  "message": {
    "id": "cuid",
    "matchId": "demo",
    "user": { "id": "cuid", "name": "Asha" },
    "message": "What a fantastic six!",
    "createdAt": "2026-12-27T10:00:00.000Z"
  }
}
```

Auth: `401` unauthenticated, `403` for ADMIN (only FAN accounts post). `404` unknown match. Public user fields only — never email.

### `GET /api/matches/:id/chat?before=<messageId>&limit=50`

Public. Returns **approved** messages only, newest first. `limit` 1–100 (default 50). `before` is the `nextCursor` from the previous page.

```json
{
  "messages": [
    {
      "id": "cuid",
      "matchId": "demo",
      "user": { "id": "cuid", "name": "Asha" },
      "message": "…",
      "createdAt": "…"
    }
  ],
  "nextCursor": "cuid-or-null",
  "hasMore": true
}
```

### `GET /api/matches/:id/commentary?limit=50`

Public. Latest completed commentary lines for the match, ascending by ball sequence. `limit` 1–200 (default 50). `404` unknown match, `400` invalid limit.

```json
{
  "matchId": "demo",
  "commentary": [
    {
      "id": "cuid",
      "matchId": "demo",
      "seq": 42,
      "commentary": "Four! Driven through the covers…",
      "provider": "mock",
      "createdAt": "…"
    }
  ],
  "failedSequences": [41]
}
```

`failedSequences` lists deliveries whose commentary generation exhausted retries; the UI shows “AI commentary unavailable for this delivery” for them and never displays failed text as commentary.

### `POST /api/matches/:id/ask` — FAN only

Body: `{ "question": "Who is the top scorer?", "history"?: [{ "role": "user" | "assistant", "content": "…" }] }` (question 1–500 chars, history up to 6 turns).

The server builds `MatchEvidence` from persisted rows only (score, innings, batters, bowlers, last over, recent deliveries, fall of wickets, partnership, chase equation, top performers), asks the configured provider, validates the structured output and enforces that the answer is grounded. Unsupported questions receive the fixed sentence `I don't have enough information in the current match data to answer that accurately.` with `grounded: false`.

`200 OK`:

```json
{
  "matchId": "demo",
  "question": "Who is the top scorer?",
  "answer": "…",
  "grounded": true,
  "sources": ["topScorer", "batting"]
}
```

`429 AI_RATE_LIMITED`, `503 AI_UNAVAILABLE`, `404` unknown match, `401`/`403` as above. The question text and evidence are wrapped as untrusted data; prompt-injection attempts cannot change the tool's grounding rules and internal prompts are never returned.

### WebSocket events added in Phase 5

Sent to clients subscribed to the same match, over the existing `/ws?matchId=:id&since=:seq` connection (no new socket):

```json
{
  "type": "chat",
  "message": {
    "id": "cuid",
    "matchId": "demo",
    "user": { "id": "cuid", "name": "Asha" },
    "message": "…",
    "createdAt": "…"
  }
}
```

```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 42,
  "commentary": "Four! Driven through the covers…"
}
```

Ball events remain exactly `{ "type": "ball", "seq": <number>, "ball": { … } }`.

---

## Phase 7 — Innings summaries, profile, push notifications, metrics

### `GET /api/matches/:id/summaries?cycle=:n`

Public. AI-generated summaries for completed innings of the match's current
cycle (or a historical cycle when `cycle` is given). The narrative is clearly
labelled AI-generated; verified numerical statistics are served separately by
`GET /api/matches/:id` (innings totals) — never inside the summary text.

`200 OK`:

```json
{
  "matchId": "demo",
  "cycleNumber": 3,
  "aiConfigured": true,
  "summaries": [
    {
      "id": "cuid",
      "matchId": "demo",
      "inningsId": "cuid",
      "cycleNumber": 3,
      "inningsNumber": 1,
      "status": "COMPLETED",
      "summary": "Mumbai Strikers posted 162/6 in 20 overs, led by Arjun Deshmukh with 64. …",
      "provider": "mock",
      "model": "mock-rules-v1",
      "generatedAt": "2026-12-27T10:00:00.000Z",
      "createdAt": "2026-12-27T09:59:50.000Z"
    }
  ]
}
```

`status` is one of `PENDING` | `PROCESSING` | `COMPLETED` | `FAILED`; `summary`,
`provider`, `model` and `generatedAt` are `null` unless `COMPLETED`. When
`FAILED`, the UI shows “AI summary unavailable for this innings” and the
verified scorecard remains visible. When no AI provider is configured,
`aiConfigured` is `false` and jobs stay `PENDING` (nothing is fabricated).
One summary exists per innings (unique `inningsId`); opening the page never
regenerates it. `404` for an unknown match.

### `GET /api/profile` — authenticated

The signed-in user's account information, real aggregate activity statistics
and notification preferences. Never returns password hashes.

```json
{
  "user": { "id": "cuid", "name": "Asha", "email": "asha@example.com", "role": "FAN" },
  "stats": {
    "predictions": 12,
    "points": 73,
    "exactPredictions": 5,
    "chatMessages": 9,
    "joinedAt": "…"
  },
  "preferences": {
    "enabled": true,
    "wickets": true,
    "boundaries": true,
    "overCompleted": false,
    "matchCompleted": true,
    "predictions": true,
    "summaries": false
  },
  "push": { "configured": false, "subscriptions": 0 }
}
```

### `PATCH /api/profile` — authenticated

Body: `{ "name": "New Name" }` (2–80 chars). Updates the display name, sets a
refreshed session cookie and returns `{ "user": { … }, "token": "<jwt>" }`.
`400 VALIDATION_ERROR`, `401 UNAUTHORIZED`.

### `GET /api/push/config` — public

Returns whether Web Push is configured and the VAPID **public** key (never the
private key):

```json
{ "enabled": true, "publicKey": "B…" }
```

When keys are not configured: `{ "enabled": false, "publicKey": null }`.

### `POST /api/push/subscribe` — FAN only

Body: `{ "subscription": { "endpoint": "https://…", "keys": { "p256dh": "…", "auth": "…" } }, "userAgent"?: "…" }`.
The endpoint must be HTTPS (loopback HTTP is accepted for local development).
Registers or refreshes the browser's push subscription for the signed-in fan
(upsert on `endpoint`). `201`:

```json
{
  "subscription": { "id": "cuid", "endpoint": "https://…", "createdAt": "…" },
  "pushConfigured": true
}
```

`400 VALIDATION_ERROR`, `401`, `403` (ADMIN).

### `POST /api/push/unsubscribe` — FAN only

Body: `{ "endpoint": "https://…" }`. Removes the caller's subscription for that
endpoint. Idempotent `204`. `400 VALIDATION_ERROR` for an invalid URL.

### `GET /api/push/preferences` — FAN only

`200 OK`: `{ "preferences": { …same shape as above… }, "subscriptions": 1, "pushConfigured": true }`.
Defaults when the fan has never changed preferences: `enabled`, `wickets`,
`boundaries`, `matchCompleted`, `predictions` = `true`; `overCompleted`,
`summaries` = `false`.

### `PUT /api/push/preferences` — FAN only

Body: any non-empty subset of `{ enabled, wickets, boundaries, overCompleted, matchCompleted, predictions, summaries }` (booleans).
Returns `{ "preferences": { … } }`. `400 VALIDATION_ERROR` for an empty or invalid body.

### `POST /api/push/test` — FAN only

Enqueues a test notification to the caller's registered subscriptions (dispatched
asynchronously by the notification worker). `202 { "queued": true, "subscriptions": 1 }`.
`404 NOT_FOUND` when the caller has no subscription.

### `GET /api/metrics` — Prometheus text exposition format

Disabled when `METRICS_ENABLED=false` (`404`). When `METRICS_TOKEN` is set,
requires `Authorization: Bearer <METRICS_TOKEN>` (or `?token=`) and returns `401`
otherwise. Content type `text/plain; version=0.0.4; charset=utf-8`.

Key series (all prefixed `krikbuzz_`):

| Metric                                                                                                                                                                                                                                                                      | Type                         | Labels                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------- |
| `http_requests_total`                                                                                                                                                                                                                                                       | counter                      | `method`, `route` (matched pattern or `unmatched`), `status` (class) |
| `http_request_duration_seconds`                                                                                                                                                                                                                                             | histogram                    | `method`, `route`                                                    |
| `http_errors_total`                                                                                                                                                                                                                                                         | counter                      | `route`, `status` (5xx only)                                         |
| `ws_connections_active` / `ws_connections_total` / `ws_disconnections_total`                                                                                                                                                                                                | gauge / counters             | —                                                                    |
| `ws_ball_events_delivered_total`                                                                                                                                                                                                                                            | counter                      | —                                                                    |
| `ball_delivery_latency_seconds`                                                                                                                                                                                                                                             | histogram                    | — (age of the ball at send: commit → client)                         |
| `ws_replays_total`, `ws_replayed_balls_total`, `ws_sequence_gaps_total`, `ws_upgrade_rejections_total`                                                                                                                                                                      | counters                     | `code` (rejections)                                                  |
| `simulator_running`, `simulator_paused`, `redis_publisher_up`, `redis_subscriber_up`, `ai_configured`, `push_configured`                                                                                                                                                    | gauges (0/1)                 | —                                                                    |
| `commentary_jobs_pending`, `commentary_jobs_failed`, `commentary_jobs_total{outcome}`                                                                                                                                                                                       | gauges / counter             | —                                                                    |
| `commentary_processing_seconds`                                                                                                                                                                                                                                             | histogram                    | —                                                                    |
| `innings_summary_jobs_pending`, `innings_summary_jobs_failed`, `innings_summary_jobs_total{outcome}`, `innings_summary_latency_seconds`                                                                                                                                     | gauges / counter / histogram | —                                                                    |
| `notification_jobs_pending`, `notification_jobs_failed`, `notification_jobs_enqueued_total{event_type}`, `notification_jobs_total{outcome}`, `push_notifications_sent_total{event_type}`, `push_subscriptions_registered_total`, `push_subscriptions_removed_total{reason}` | gauges / counters            | —                                                                    |
| `moderation_messages_total{decision}`, `chat_messages_approved_total`, `chat_messages_rejected_total`, `chat_rate_limited_total`                                                                                                                                            | counters                     | —                                                                    |
| `prediction_submissions_total`, `prediction_scoring_total{outcome}`, `predictions_pending`                                                                                                                                                                                  | counter / gauge              | —                                                                    |
| `ai_requests_total{operation,provider,outcome}`, `ai_provider_failures_total{operation,provider}`, `ai_request_duration_seconds{operation,provider}`                                                                                                                        | counter / histogram          | —                                                                    |

No secrets, user ids, emails or free-text values ever appear as labels.

### WebSocket events added in Phase 7

Published on the same `/ws` connection after the summary row commits:

```json
{
  "type": "summary",
  "matchId": "demo",
  "summary": {
    "id": "cuid",
    "matchId": "demo",
    "inningsId": "cuid",
    "cycleNumber": 3,
    "inningsNumber": 1,
    "status": "COMPLETED",
    "summary": "…",
    "provider": "mock",
    "model": "mock-rules-v1",
    "generatedAt": "…",
    "createdAt": "…"
  }
}
```

### Health additions (Phase 7)

`GET /api/health` is unchanged: exactly `{ "status": "ok" }` (`503 { "status": "error" }` when the database is unreachable).
`GET /api/health/ready` now also reports informational worker checks that never
degrade readiness: `checks.commentaryWorker`, `checks.summaryWorker`,
`checks.notificationWorker` (`"ok"` | `"disabled"`).
