# Krikbuzz Live — Data Model

The schema lives in `prisma/schema.prisma`; migrations are in `prisma/migrations`. It uses PostgreSQL with Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg` driver adapter).

## Entity-relationship overview

```
User 1───* Prediction *───1 Match 1───* Innings 1───* Ball
User 1───* ChatMessage *──1 Match        │              │
                                          │              │
Team 1───* Match (home)                   └──* Commentary ┘
Team 1───* Match (away)                      (via matchId + ballSequence)
Team 1───* Player
```

## Enums

| Enum                 | Values                                                                                 | Notes                                                    |
| -------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `Role`               | `FAN`, `ADMIN`                                                                         | Public signup always creates `FAN`                       |
| `MatchStatus`        | `UPCOMING`, `LIVE`, `COMPLETED`                                                        | Drives home-page sections                                |
| `ExtraType`          | `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`, `PENALTY`                                         | `WIDE` and `NO_BALL` are not legal balls                 |
| `WicketType`         | `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET`, `RETIRED_HURT`, `OTHER` |                                                          |
| `PredictionBucket`   | `ZERO_TO_FIVE`, `SIX_TO_TEN`, `ELEVEN_PLUS`                                            | Display labels 0–5, 6–10, 11+ live in `@krikbuzz/shared` |
| `ModerationStatus`   | `PENDING`, `APPROVED`, `BLOCKED`, `FLAGGED`                                            | Chat moderation state                                    |
| `CommentaryProvider` | `AI`, `TEMPLATE`                                                                       | `TEMPLATE` is the deterministic fallback                 |

## Entities

### `User`

| Field                     | Type        | Constraints                   |
| ------------------------- | ----------- | ----------------------------- |
| `id`                      | String      | PK, cuid                      |
| `name`                    | String(80)  |                               |
| `email`                   | String(254) | **Unique**                    |
| `passwordHash`            | String      | bcrypt hash; never serialised |
| `role`                    | Role        | default `FAN`                 |
| `createdAt` / `updatedAt` | DateTime    |                               |

Indexes: `email` (unique), `role`, `createdAt`.

### `Team`

| Field          | Type        | Constraints              |
| -------------- | ----------- | ------------------------ |
| `id`           | String      | PK                       |
| `name`         | String(100) | **Unique**               |
| `shortName`    | String(10)  | **Unique** (e.g. `MUM`)  |
| `primaryColor` | String(7)?  | Hex colour for UI badges |
| `createdAt`    | DateTime    |                          |

### `Player`

| Field                         | Type   | Constraints                                    |
| ----------------------------- | ------ | ---------------------------------------------- |
| `id`                          | String | PK                                             |
| `name` / `shortName` / `role` | String | role is a free-text label (batter/bowler/etc.) |
| `teamId`                      | String | FK → `Team.id`, `ON DELETE CASCADE`            |

Unique `(teamId, name)`; index `teamId`.

### `Match`

| Field                                     | Type         | Notes                                                    |
| ----------------------------------------- | ------------ | -------------------------------------------------------- |
| `id`                                      | String       | PK — human-readable ids such as `demo` are allowed       |
| `title`                                   | String(160)  |                                                          |
| `venue`                                   | String(120)? |                                                          |
| `status`                                  | MatchStatus  | default `UPCOMING`                                       |
| `homeTeamId` / `awayTeamId`               | String       | FK → `Team.id`, `ON DELETE RESTRICT` (preserves history) |
| `currentInnings`                          | Int          | 0 before start, then 1 or 2                              |
| `currentScore` / `wickets` / `legalBalls` | Int          | Denormalised scoreboard for the current innings          |
| `sequence`                                | Int          | Last ball sequence emitted; strictly increasing from 1   |
| `startedAt` / `completedAt`               | DateTime?    |                                                          |
| `createdAt` / `updatedAt`                 | DateTime     |                                                          |

Indexes: `status`, `(status, createdAt)`, `homeTeamId`, `awayTeamId`.

### `Innings`

| Field                                  | Type   | Constraints                                                 |
| -------------------------------------- | ------ | ----------------------------------------------------------- |
| `id`                                   | String | PK                                                          |
| `matchId`                              | String | FK → `Match.id`, `ON DELETE CASCADE`                        |
| `inningsNumber`                        | Int    | 1 or 2                                                      |
| `battingTeamId` / `bowlingTeamId`      | String | FK → `Team.id`, `ON DELETE RESTRICT`                        |
| `totalRuns` / `wickets` / `legalBalls` | Int    | Aggregate state kept in sync with `Ball` in one transaction |

Unique `(matchId, inningsNumber)`; index `matchId`.

### `Ball`

| Field                                                           | Type     | Notes                                  |
| --------------------------------------------------------------- | -------- | -------------------------------------- |
| `id`                                                            | String   | PK                                     |
| `matchId`                                                       | String   | FK → `Match.id`, cascade               |
| `inningsId`                                                     | String   | FK → `Innings.id`, cascade             |
| `sequence`                                                      | Int      | Strictly increasing per match from 1   |
| `overNumber`                                                    | Int      | 1-based over within the innings        |
| `deliveryNumber`                                                | Int      | 1-based slot within the over           |
| `battingRuns` / `extras` / `totalRuns`                          | Int      |                                        |
| `isLegal`                                                       | Boolean  | false for wides and no-balls           |
| `extraType` / `wicketType`                                      | Enum?    |                                        |
| `strikerId` / `nonStrikerId` / `bowlerId` / `dismissedBatterId` | String?  | FK → `Player.id`, `ON DELETE SET NULL` |
| `createdAt`                                                     | DateTime |                                        |

Constraints: **unique `(matchId, sequence)`**, **unique `(inningsId, sequence)`**. Indexes: `(matchId, createdAt)`, `(inningsId, overNumber)`.

### `Prediction`

| Field           | Type             | Notes                              |
| --------------- | ---------------- | ---------------------------------- |
| `id`            | String           | PK                                 |
| `matchId`       | String           | FK → `Match.id`, cascade           |
| `userId`        | String           | FK → `User.id`, cascade            |
| `inningsNumber` | Int              |                                    |
| `overNumber`    | Int              |                                    |
| `bucket`        | PredictionBucket |                                    |
| `points`        | Int              | 0 unresolved, 10 exact, 3 adjacent |
| `scoredAt`      | DateTime?        |                                    |
| `submittedAt`   | DateTime         | default now                        |

Constraints: **unique `(matchId, userId, inningsNumber, overNumber)`** — one prediction per fan per over. Indexes: `(matchId, inningsNumber, overNumber)` (over scoring), `(userId, points)` and `(userId, submittedAt)` (leaderboard).

### `ChatMessage`

| Field              | Type             | Notes                    |
| ------------------ | ---------------- | ------------------------ |
| `id`               | String           | PK                       |
| `matchId`          | String           | FK → `Match.id`, cascade |
| `userId`           | String           | FK → `User.id`, cascade  |
| `message`          | String(500)      |                          |
| `moderationStatus` | ModerationStatus | default `APPROVED`       |
| `createdAt`        | DateTime         |                          |

Indexes: `(matchId, createdAt)`, `(matchId, moderationStatus)`, `(userId, createdAt)` (chat rate-limit queries).

### `Commentary`

| Field          | Type               | Notes                                                               |
| -------------- | ------------------ | ------------------------------------------------------------------- |
| `id`           | String             | PK                                                                  |
| `matchId`      | String             | FK → `Match.id`, cascade                                            |
| `ballSequence` | Int                | Matches `Ball.sequence` for the same match                          |
| `text`         | String(500)        |                                                                     |
| `provider`     | CommentaryProvider | `TEMPLATE`, `AI`, `GEMINI`, `GROQ`, `OPENROUTER`, `BEDROCK`, `MOCK` |
| `createdAt`    | DateTime           |                                                                     |

Constraints: **unique `(matchId, ballSequence)`** and composite FK `(matchId, ballSequence)` → `Ball(matchId, sequence)` with cascade. Index `(matchId, createdAt)`.

## Referential integrity and transaction safety

- Deleting a `Match` cascades to innings, balls, predictions, chat and commentary; `User`, `Team` and `Player` rows survive.
- Teams referenced by a match or innings cannot be deleted (`RESTRICT`).
- The future ball-processing service (Phase 2) will run in a single `prisma.$transaction`: increment `Match.sequence`, insert `Ball`, update `Innings` and `Match` scoreboard aggregates, and optionally insert `Commentary`. Unique constraints on sequence prevent duplicates under concurrent writers.

## Phase 2 additions (additive migration `20261227000000_phase2_cycles`, `20261227010000_phase2_innings_state`)

- `Match.cycleNumber` (default 1), `Match.result` (`CHASING_WON | DEFENDING_WON | TIE`, nullable), `Match.lastBallAt`.
- `MatchCycle` table: `(matchId, cycleNumber)` unique, `status` (`IN_PROGRESS | COMPLETED`), `result`, `startedAt`, `completedAt`.
- `Innings.cycleNumber`, `Innings.status` (`IN_PROGRESS | COMPLETED`), `Innings.startedAt`, `Innings.completedAt`; unique key is now `(matchId, cycleNumber, inningsNumber)` so looping cycles keep historical innings.
- `Innings.strikerId`, `nonStrikerId`, `bowlerId` (FK → `Player`, `SET NULL`) persist the live batting/bowling state transactionally.
- `Ball.cycleNumber` + index `(matchId, cycleNumber, sequence)` for cycle-scoped timelines.
- `Player.battingOrder` (1 = opener) drives the deterministic batting order; demo teams each have 11 synthetic players.

All changes are additive; existing rows received sensible defaults (`cycleNumber = 1`, `status = IN_PROGRESS`).

## Phase 4 additions (additive migrations `20261227020000_phase4_predictions`, `20261227020100_phase4_prediction_void`)

- `PredictionStatus` enum: `PENDING`, `SCORED`, `VOID` (voiced when the innings ended before the target over started).
- `Prediction.inningsId` (nullable FK → `Innings.id`, cascade) — the specific innings, which identifies the match cycle and innings number so the same over number can be predicted again in later innings/cycles.
- `Prediction.actualRuns Int?`, `Prediction.actualBucket PredictionBucket?`, `Prediction.status PredictionStatus @default(PENDING)`.
- Unique constraint replaced: `(userId, inningsId, overNumber)` (one prediction per fan per innings per over). The old `(matchId, userId, inningsNumber, overNumber)` unique index is dropped so repeated cycles work.
- New indexes: `(matchId, status)` for leaderboard aggregation, `(matchId, inningsId, overNumber)`, `(inningsId, overNumber, status)` for over scoring/reconciliation, `(userId, status)`.
- All existing prediction rows would be preserved; the migration is additive apart from the replaced unique index.

## Phase 5 additions (additive migration `20261227030000_phase5_chat_commentary`)

- `CommentaryStatus` enum: `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` — drives the durable per-ball commentary outbox worker.
- `CommentaryProvider` enum extended with `GEMINI`, `GROQ`, `OPENROUTER`, `BEDROCK`, `MOCK` (alongside `TEMPLATE` and `AI`) so each record stores the provider that generated it.
- `Commentary` outbox columns: `model` (provider model id, null while pending), `generationStatus` (default `PENDING`), `attempts` (default 0), `nextRetryAt`, `lastAttemptAt`, `lastErrorCode`, `processedAt`, `updatedAt`. The `text` column stays `''` until generation completes. Index `(generationStatus, nextRetryAt)` supports the worker's due-job claim query; unique `(matchId, ballSequence)` guarantees exactly one commentary record per ball.
- `ChatMessage` index `(matchId, moderationStatus, createdAt)` / `(userId, createdAt)` back approved-only cursor pagination and the Redis rate-limit audit. Only `APPROVED` rows are exposed by the API; rejected messages are never persisted.

## Phase 7 additions (additive migrations `20261227041810_phase7_notifications_summaries`, `20261227050000_phase7_notification_outbox`)

All Phase 7 changes are additive — new tables, new enum types, and one new
boolean column with a default. No existing table or row is dropped or rewritten.

### `InningsSummary` — durable AI innings summary outbox (one row per innings)

| Column                                                                     | Type                                                                    | Notes                                                |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------- |
| `id`                                                                       | `String` PK                                                             | cuid                                                 |
| `matchId`                                                                  | FK → `Match` (cascade)                                                  |                                                      |
| `inningsId`                                                                | FK → `Innings` (cascade), **unique**                                    | One summary per innings row — the idempotency key    |
| `cycleNumber`, `inningsNumber`                                             | `Int`                                                                   | Denormalised for display and cycle queries           |
| `text`                                                                     | `VarChar(1500)` default `''`                                            | Empty until generation completes                     |
| `provider`                                                                 | `CommentaryProvider` default `TEMPLATE`                                 | Reuses the provider enum (`MOCK`, `GEMINI`, …)       |
| `model`                                                                    | `VarChar(120)?`                                                         | Provider model id                                    |
| `generationStatus`                                                         | `InningsSummaryStatus` (`PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`) | Durable outbox state                                 |
| `attempts`, `nextRetryAt`, `lastAttemptAt`, `lastErrorCode`, `processedAt` |                                                                         | Retry/backoff bookkeeping, identical to `Commentary` |
| `createdAt`, `updatedAt`                                                   | `DateTime`                                                              |                                                      |

Indexes: `(matchId, cycleNumber)` for listing a cycle, `(generationStatus, nextRetryAt)`
for the worker's due-job claim. A row is created inside the ball transaction
that completes the innings (`enqueueInningsSummary`, `upsert` on `inningsId`), so
a completed innings always has exactly one durable job even if the AI provider
is down.

### `NotificationPreference` — per-user push preferences (1:1 with `User`)

| Column           | Type                              | Default | Meaning                                                           |
| ---------------- | --------------------------------- | ------- | ----------------------------------------------------------------- |
| `userId`         | FK → `User` (cascade), **unique** |         | Owner                                                             |
| `enabled`        | `Boolean`                         | `true`  | Master switch                                                     |
| `wickets`        | `Boolean`                         | `true`  | Wicket alerts                                                     |
| `boundaries`     | `Boolean`                         | `true`  | Four/six alerts                                                   |
| `overCompleted`  | `Boolean`                         | `false` | Over-complete alerts (quiet by default)                           |
| `matchCompleted` | `Boolean`                         | `true`  | Match cycle result alerts                                         |
| `predictions`    | `Boolean`                         | `true`  | Personal prediction-score alerts                                  |
| `summaries`      | `Boolean`                         | `false` | AI innings summary alerts (added in the second Phase 7 migration) |

A missing row means the defaults apply (no row is needed until a fan changes a
preference). Consent to receive pushes is the existence of a `PushSubscription`;
this row only narrows what is delivered.

### `PushSubscription` — browser Web Push subscriptions

| Column                                             | Type                           | Notes                                                                    |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `id`                                               | `String` PK                    |                                                                          |
| `userId`                                           | FK → `User` (cascade), indexed | Owner; re-subscribing the same endpoint on another account re-assigns it |
| `endpoint`                                         | `VarChar(2048)` **unique**     | Browser push endpoint (HTTPS)                                            |
| `p256dh`, `auth`                                   | `VarChar(255)`                 | Subscription encryption keys from the browser                            |
| `userAgent`                                        | `VarChar(300)?`                | Diagnostics only                                                         |
| `failureCount`, `lastFailureAt`, `lastDeliveredAt` |                                | Used to remove subscriptions that fail repeatedly or return 404/410      |

### `NotificationJob` — durable push-notification outbox

| Column                                                      | Type                                                                                                                        | Notes                                                                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `id`                                                        | `String` PK                                                                                                                 |                                                                                                              |
| `eventType`                                                 | `NotificationEventType` (`WICKET`, `BOUNDARY`, `OVER_COMPLETED`, `MATCH_COMPLETED`, `PREDICTION_SCORED`, `INNINGS_SUMMARY`) | Which fan preference gates it                                                                                |
| `matchId`                                                   | FK → `Match` (cascade)                                                                                                      |                                                                                                              |
| `ballSequence`                                              | `Int?`                                                                                                                      | Triggering delivery for ball-derived events                                                                  |
| `userId`                                                    | FK → `User` (cascade), nullable                                                                                             | Target fan for personal events (prediction score); null = broadcast to eligible subscribers                  |
| `dedupeKey`                                                 | `VarChar(160)` **unique**                                                                                                   | Idempotency key (e.g. `ball:demo:42:WICKET`, `prediction:<id>`, `summary:<id>`); enqueueing twice is a no-op |
| `payload`                                                   | `Json` default `{}`                                                                                                         | Small ids/numbers; the message text is resolved from persisted rows by the worker                            |
| `status`                                                    | `NotificationJobStatus` (`PENDING`, `PROCESSING`, `COMPLETED`, `SKIPPED`, `FAILED`)                                         | `SKIPPED` = push not configured, no eligible subscriber, or payload unavailable                              |
| `attempts`, `nextAttemptAt`, `lastErrorCode`, `processedAt` |                                                                                                                             | Retry/backoff bookkeeping                                                                                    |

Indexes: `(status, nextAttemptAt)` for claiming due jobs, `(matchId, createdAt)`
and `(userId, createdAt)` for diagnostics. Jobs are created **inside the same
transaction as the ball, prediction scoring, or innings summary** so an event
and its notification are atomic; dispatch happens asynchronously in the worker,
so a push failure can never block or roll back scoring or ball delivery.

## Seed data

`prisma/seed.ts`:

- Creates 4 clearly-labelled synthetic demo teams, 11 fictional players per team and the `demo` match shell (idempotent upsert, shared with the simulator via `ensureDemoData`).
- Provisions an `ADMIN` only when `ADMIN_PASSWORD` is set in the environment (minimum 12 characters); no password is hardcoded.
- Safe to re-run; existing demo match state is left untouched.
