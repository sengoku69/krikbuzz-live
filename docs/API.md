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

## Reserved for later phases (contract fixed, currently `501 NOT_IMPLEMENTED`)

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

### `POST /api/matches/:id/predictions` — Phase 4

Requires authentication (FAN or ADMIN). Request:

```json
{ "inningsNumber": 1, "overNumber": 3, "bucket": "SIX_TO_TEN" }
```

Buckets: `ZERO_TO_FIVE` (0–5), `SIX_TO_TEN` (6–10), `ELEVEN_PLUS` (11+). One prediction per user per over; predictions lock when the over begins; locked/duplicate submissions return `409`. Scoring after the over: exact bucket 10 points, adjacent bucket 3 points, otherwise 0.

### `GET /api/matches/:id/leaderboard` — Phase 4

Public. Response:

```json
{
  "matchId": "demo",
  "entries": [
    {
      "rank": 1,
      "userId": "...",
      "name": "Demo User",
      "points": 23,
      "predictions": 4,
      "exactHits": 2,
      "adjacentHits": 1
    }
  ]
}
```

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

`overview.realtime` now reports `{ connectedClients, subscribedClients, websocketEnabled, redisConnected, degraded }`.
