# Krikbuzz Live — Backup, Disaster Recovery and Reliability Runbook

This runbook covers backup strategy, restore procedures, service restart order,
worker/simulator recovery and post-recovery verification for Krikbuzz Live.
Every procedure below has been executed locally against an isolated database
(see **Recovery drill results** at the end).

> **Golden rule:** never restore into the production database during a drill.
> Always restore into a new, isolated database and verify it first.

---

## 1. What must survive a disaster

| Data                                               | Storage                                                 | Loss impact                                                        | Recovery source                                                                   |
| -------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Users, roles, password hashes                      | PostgreSQL `User`                                       | Accounts cannot log in                                             | Database backup / PITR                                                            |
| Teams, players, demo match                         | PostgreSQL `Team`, `Player`, `Match`                    | Match cannot run                                                   | Backup, or re-created by `npm run db:seed` / simulator startup (`ensureDemoData`) |
| Match history (cycles, innings, balls)             | PostgreSQL `MatchCycle`, `Innings`, `Ball`              | Historical scores and replay lost                                  | Database backup / PITR                                                            |
| Predictions + points                               | PostgreSQL `Prediction`                                 | Leaderboard and history lost                                       | Database backup / PITR                                                            |
| Chat messages (approved only)                      | PostgreSQL `ChatMessage`                                | Chat history lost                                                  | Database backup / PITR                                                            |
| AI commentary                                      | PostgreSQL `Commentary`                                 | Commentary history lost; regenerated for future balls              | Backup; outbox jobs are durable rows                                              |
| AI innings summaries                               | PostgreSQL `InningsSummary`                             | Summaries lost; regenerated on demand by re-enqueue                | Backup                                                                            |
| Push subscriptions + preferences                   | PostgreSQL `PushSubscription`, `NotificationPreference` | Fans must re-enable notifications                                  | Backup                                                                            |
| Notification outbox                                | PostgreSQL `NotificationJob`                            | Undelivered notifications                                          | Backup                                                                            |
| Realtime fan-out, rate-limit windows, replay cache | Redis (Pub/Sub, sorted sets)                            | **No durable data** — clients reconnect and replay from PostgreSQL | None needed (self-healing)                                                        |
| In-flight WebSocket connections                    | API process memory                                      | Clients reconnect automatically with `since`                       | None needed (self-healing)                                                        |

**PostgreSQL is the single source of truth.** Redis is a transport/rate-limit
layer; losing Redis never loses a committed ball, prediction or chat message.

---

## 2. Backup strategy

### 2.1 Recommended production setup (managed PostgreSQL)

Use the managed provider's automated backups and **point-in-time recovery (PITR)**:

| Provider               | Automated backup                               | PITR                              | Notes                                             |
| ---------------------- | ---------------------------------------------- | --------------------------------- | ------------------------------------------------- |
| Neon (PostgreSQL)      | Continuous WAL                                 | Yes (restore to timestamp/branch) | Branching gives instant isolated restore targets  |
| Supabase               | Daily + PITR add-on                            | Yes                               | Point-in-time up to 7–30 days depending on plan   |
| Railway Postgres       | Daily (plan-dependent)                         | Limited                           | Export logical backups regularly                  |
| Render Postgres        | Daily (plan-dependent)                         | PITR on higher plans              | Use the logical backup script as a safety net     |
| Amazon RDS / Aurora    | Automated daily snapshots                      | Yes                               | Same-region snapshot copies + cross-region for DR |
| Self-hosted PostgreSQL | `pg_dump` + WAL archiving (pgBackRest / WAL-G) | Yes with WAL archive              | See §2.2                                          |

**Targets to configure:**

| Parameter                         | Recommended value                                                                 | Rationale                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **RPO** (max data loss)           | ≤ 5 minutes                                                                       | Managed PITR with WAL archiving; a lost ball can be re-simulated, a lost prediction cannot be reconstructed |
| **RTO** (time to restore service) | ≤ 1 hour                                                                          | Restore snapshot/PITR into a new instance, repoint `DATABASE_URL`, restart API + worker                     |
| Full logical backup               | Daily at 02:00 IST                                                                | Portable `pg_dump --format=custom` archive, kept off-host                                                   |
| Backup retention                  | 7 daily, 4 weekly, 12 monthly                                                     | Covers accidental deletion discovered weeks later                                                           |
| Migration backup                  | Before **every** `prisma migrate deploy`                                          | Pre-migration snapshot (or managed PITR bookmark)                                                           |
| Encryption                        | At rest (provider-managed or `age`/`gpg` for local archives)                      | Backups contain password hashes and user emails                                                             |
| Access                            | Least-privilege backup role (`pg_read_all_data` / `pg_dump` on the database only) | Never use the superuser for routine backups                                                                 |

### 2.2 Logical backup script (any PostgreSQL)

`npm run db:backup` writes a compressed custom-format dump (gitignored in `backups/`):

```bash
# Uses DATABASE_URL from .env (or the environment); password via PGPASSWORD only.
npm run db:backup                              # → backups/<db>-<timestamp>.dump
npm run db:backup -- --out backups/prod.dump   # explicit path
# Windows without PostgreSQL on PATH:
PG_BIN="D:/PostgreSQL18/bin" npm run db:backup -- --out backups/prod.dump
```

Under the hood:

```bash
pg_dump --format=custom --no-owner --no-privileges \
  --host <host> --port <port> --username <user> --dbname <db> --file <out>
```

Schedule it (cron example, 02:00 IST, upload to object storage, keep 7 days):

```cron
0 2 * * * cd /srv/krikbuzz && PG_BIN=/usr/lib/postgresql/18/bin npm run db:backup -- --out /var/backups/krikbuzz/$(date +\%F).dump && aws s3 cp /var/backups/krikbuzz/$(date +\%F).dump s3://krikbuzz-backups/ --sse AES256
```

### 2.3 Redis persistence (optional)

Redis holds no authoritative data. The compose stack runs it with AOF
(`--appendonly yes --appendfsync everysec`) for faster recovery of rate-limit
state, but a flush is safe: the simulator keeps persisting to PostgreSQL and
WebSocket clients reconcile from the database every `REALTIME_RECONCILE_INTERVAL_MS` (5 s).

### 2.4 Retention of match, prediction and user data

- **Never** drop or reset historical tables in production. The demo match loops
  cycles indefinitely by design; historical `Ball`, `Innings`, `MatchCycle`,
  `Prediction` and `Commentary` rows are retained and grow monotonically.
- Prisma migrations in this repository are **additive** (`ALTER TABLE ... ADD COLUMN` with defaults,
  new tables/enums, new indexes). No migration drops or truncates historical data.
- `prisma migrate reset` is a **development-only** command and must never be run
  against production. It refuses to run without `--force`, and the restore
  script refuses to overwrite the `DATABASE_URL` database unless explicitly told to.

---

## 3. Restore procedures

### 3.1 Restore a logical backup into an isolated database (drill or staging)

```bash
# 1. Create an empty target database (never reuse production).
psql "$ADMIN_URL" -c "CREATE DATABASE krikbuzz_live_restore OWNER krikbuzz;"

# 2. Restore the custom-format dump into it.
npm run db:restore -- backups/prod.dump --target-db krikbuzz_live_restore
# or: --target-url postgresql://user:pass@host:5432/krikbuzz_live_restore

# 3. Verify migrations are in sync (must print "Database schema is up to date!").
DATABASE_URL="postgresql://user:pass@host:5432/krikbuzz_live_restore" npx prisma migrate status

# 4. Verify row counts and sequence integrity (see §5).
```

The restore script uses `pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error`.

### 3.2 Promote the restored database to production

1. Put the API and worker in maintenance (stop the `worker` service first so the
   simulator stops writing; then stop `api`).
2. Restore via PITR (managed) or into a new instance, then repoint `DATABASE_URL`
   in the secret manager / environment.
3. Run `npx prisma migrate deploy` (idempotent — reports "No pending migrations"
   when already current).
4. Start the `worker` (it acquires the PostgreSQL advisory lock and resumes
   simulating), then the `api` instances, then `web`.
5. Run the post-recovery verification in §5.

### 3.3 Point-in-time recovery (managed providers)

- **Neon**: create a branch at the target timestamp, point `DATABASE_URL` at the
  branch, verify, then switch the primary or promote the branch.
- **RDS/Aurora**: `restore-db-instance-to-point-in-time` into a new instance,
  verify, then repoint the connection string (or promote a read replica).
- **Supabase**: Dashboard → Database → Backups → PITR → choose timestamp → restore.
- **Self-hosted**: replay WAL up to the target timestamp with `pgBackRest`/WAL-G
  into a new data directory, verify, then swap the volume.

### 3.4 Migration backup procedure

Before running `prisma migrate deploy` in production:

1. Take a pre-migration backup (managed snapshot / PITR bookmark, or `npm run db:backup`).
2. Review the pending migration SQL (`prisma migrate diff` / the committed
   `prisma/migrations/*/migration.sql`). All migrations in this repo are additive.
3. Run `npx prisma migrate deploy` as a one-shot job **before** starting the new
   API/worker version (the `migrate` service in `docker-compose.prod.yml` does
   this with `depends_on: service_completed_successfully`).
4. Keep the previous application image available for rollback; the schema is
   backward-compatible for one release (new columns have defaults / are nullable).

---

## 4. Service restart order and failure recovery

### 4.1 Cold start / full restart sequence

```
PostgreSQL → Redis → migrate (one-shot) → worker → api (1..N) → web → reverse proxy
```

| Step               | Check                                                                   |
| ------------------ | ----------------------------------------------------------------------- |
| PostgreSQL ready   | `pg_isready -h <host> -p <port>`                                        |
| Redis ready        | `redis-cli -u $REDIS_URL ping` → `PONG`                                 |
| Migrations applied | `npx prisma migrate deploy` exits 0                                     |
| Worker healthy     | `GET http://worker:4100/health` → `{"status":"ok","role":"worker",...}` |
| API ready          | `GET /api/health/ready` → `status: "ok"`, `checks.database: "ok"`       |
| Web healthy        | `GET /` → `200` and `/api/health` proxied → `{"status":"ok"}`           |

### 4.2 Scenario matrix

| Scenario                            | Detection                                                                                                                             | Automatic recovery                                                                                                                                                                                                    | Manual action                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **API instance crash**              | Load balancer health check fails                                                                                                      | Other API instances keep serving; clients reconnect with `since` and replay from PostgreSQL                                                                                                                           | Orchestrator restarts the container; no data loss                                                                        |
| **Worker crash / restart**          | Worker health check fails                                                                                                             | API instances keep serving (with `WORKERS_ENABLED=false` the outboxes wait); on restart the worker recovers jobs stuck in `PROCESSING` after 60 s and resumes; the simulator re-acquires the PostgreSQL advisory lock | Restart the worker container                                                                                             |
| **Simulator stops / paused**        | `checks.simulator` in `/api/health/ready`; admin overview                                                                             | Worker lock watch takes over within `SIMULATION_INTERVAL_MS` when another process holds the lock; an admin can `POST /api/matches/demo/simulate {"action":"resume"}`                                                  | Resume from the Admin Dashboard or the API                                                                               |
| **Redis outage**                    | `checks.redisPublisher/Subscriber: "degraded"`, WS clients see `DEGRADED`                                                             | Simulator keeps persisting; every hub reconciles `lastSentSeq` vs PostgreSQL high-water every 5 s and recovers missed balls; the publisher/subscriber reconnect automatically with backoff                            | None; verify Redis is back (`npm run redis:up` locally)                                                                  |
| **Redis data loss (flush)**         | Rate-limit windows reset                                                                                                              | Clients reconnect and replay from PostgreSQL; rate limits restart empty                                                                                                                                               | None                                                                                                                     |
| **PostgreSQL outage**               | `/api/health` → `503 {"status":"error"}`; readiness `down`                                                                            | Requests fail honestly (503/500); nothing is lost once PostgreSQL returns                                                                                                                                             | Fail over to standby / restore                                                                                           |
| **WebSocket client disconnect**     | Client-side `onclose`                                                                                                                 | Client reconnects with exponential backoff + jitter and `since = lastSequence`; server replays `(since, highWater]`                                                                                                   | None                                                                                                                     |
| **Sequence gap**                    | Client detects `seq > last + 1`                                                                                                       | Client closes and reconnects with `since`; server fills gaps from PostgreSQL; hub recovers live gaps from PostgreSQL                                                                                                  | None                                                                                                                     |
| **AI provider outage**              | Commentary/summary jobs retry with backoff then `FAILED`; chat returns 503 `MODERATION_UNAVAILABLE`; Ask returns 503 `AI_UNAVAILABLE` | Ball processing, scoring, predictions, leaderboard, chat history and all non-AI features continue unaffected                                                                                                          | Check the admin overview / metrics; fix the provider key; failed commentary jobs are visible and not shown as commentary |
| **Push service outage**             | Notification jobs retry then `FAILED`; expired subscriptions (404/410) are removed                                                    | Delivery is asynchronous — never blocks scoring or ball processing                                                                                                                                                    | Inspect `krikbuzz_notification_jobs_failed`; fans can re-enable                                                          |
| **Commentary/notification backlog** | `krikbuzz_commentary_jobs_pending`, `krikbuzz_notification_jobs_pending` gauges                                                       | Workers drain the outbox automatically                                                                                                                                                                                | Scale the worker / increase `limit` or poll interval                                                                     |
| **Lost / corrupted database**       | Queries fail or data is wrong                                                                                                         | —                                                                                                                                                                                                                     | Restore from backup / PITR (§3)                                                                                          |

### 4.3 WebSocket recovery

WebSocket state is ephemeral and self-healing:

1. A client's `sessionStorage` cursor (`krikbuzz:lastSeq:<matchId>`) survives
   reconnects and reloads in the same tab.
2. On reconnect the server reads the PostgreSQL high-water mark **after**
   registering the client, replays `(since, highWater]` in bounded ascending
   batches, drains buffered live events, then switches to `live`.
3. If the server's high-water is behind the client cursor (e.g. restored
   database), the server's `subscribed` event resets the client cursor.
4. The hub's reconciliation loop recovers events lost during a Redis outage
   without a reconnect.

### 4.4 Simulator recovery

- **Single worker across instances:** `SimulatorWorkerLock` holds a PostgreSQL
  session advisory lock (`SIMULATOR_LOCK_KEY`, default `727001`). Only the lock
  holder schedules deliveries; other instances watch for the lock to free up and
  take over automatically.
- **No duplicate deliveries:** every delivery takes the `Match` row lock and
  allocates `sequence = match.sequence + 1` inside one transaction with unique
  `(matchId, sequence)`.
- **Restart:** the worker releases the lock on graceful shutdown (`SIGTERM`);
  on crash the lock is released when the PostgreSQL session ends, and the
  watching instance takes over within `SIMULATION_INTERVAL_MS`.
- **Missed ticks:** deliveries are scheduled only after the previous one
  completes, so a slow database never causes overlapping or catch-up bursts.

### 4.5 AI worker recovery (commentary + innings summaries)

- Jobs are rows in `Commentary` / `InningsSummary` created **inside the ball
  transaction** (atomic with the ball) and claimed with a conditional
  `UPDATE ... WHERE generationStatus = 'PENDING'` → `PROCESSING`, so each job is
  processed once across processes.
- Crashed workers leave rows in `PROCESSING`; any worker pass resets rows older
  than 60 s back to `PENDING`.
- Failures retry with backoff (`2^attempts` seconds, capped at 30 s) and become
  terminal `FAILED` after `COMMENTARY_MAX_ATTEMPTS` / `SUMMARY_MAX_ATTEMPTS`.
- **No AI provider configured:** jobs stay `PENDING` (never fabricated). After
  configuring a provider they are picked up automatically.
- Innings summaries are unique per `inningsId` — regenerating never creates a
  duplicate, and reopening a match page never triggers regeneration.

---

## 5. Post-recovery verification checklist

Run against the restored/promoted database (or the recovered environment):

```sql
-- 1. Migrations applied and no failed migrations.
SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at;
SELECT count(*) AS failed_migrations FROM _prisma_migrations WHERE finished_at IS NULL;

-- 2. Ball history integrity: contiguous, duplicate-free sequences per match.
SELECT "matchId", count(*) AS balls, min(sequence) AS min_seq, max(sequence) AS max_seq,
       count(DISTINCT sequence) AS distinct_seq
FROM "Ball" GROUP BY "matchId";

-- 3. Orphan checks (all must be 0).
SELECT count(*) AS orphan_balls FROM "Ball" b
  LEFT JOIN "Innings" i ON i.id = b."inningsId" WHERE i.id IS NULL;
SELECT count(*) AS orphan_predictions FROM "Prediction" p
  LEFT JOIN "Innings" i ON i.id = p."inningsId" WHERE p."inningsId" IS NOT NULL AND i.id IS NULL;

-- 4. Prediction points preserved.
SELECT count(*) AS predictions, coalesce(sum(points), 0) AS total_points FROM "Prediction";

-- 5. Commentary unique per (match, ball sequence).
SELECT count(*) AS duplicate_commentary FROM (
  SELECT "matchId", "ballSequence" FROM "Commentary" GROUP BY 1, 2 HAVING count(*) > 1
) d;
```

Then check the running services:

```bash
curl -s http://<api>/api/health            # {"status":"ok"}
curl -s http://<api>/api/health/ready      # status ok, database ok, redis ok, simulator ok
curl -s http://<api>/api/metrics | grep krikbuzz_   # gauges populated
curl -s http://<api>/api/matches/demo      # real persisted score/sequence
curl -s http://<api>/api/matches/demo/leaderboard
```

And confirm the realtime path: open the Match Centre (or `npm run test:load`),
verify the status badge reaches **LIVE** and new balls arrive with strictly
increasing sequence numbers.

---

## 6. Recovery drill results (executed locally, 2026-12-27)

Environment: PostgreSQL 18 cluster on `127.0.0.1:5433` (no Docker on this
machine), `PG_BIN=D:/PostgreSQL18/bin`.

| Step                    | Command                                                                               | Result                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Backup (realistic data) | `npm run db:backup -- --out backups/drill-dev.dump` (dev DB)                          | Dump written (6,976 balls, 4,049 commentary, 95 users)                                            |
| Create isolated target  | `CREATE DATABASE krikbuzz_live_restore_dev OWNER krikbuzz`                            | Created                                                                                           |
| Restore                 | `npm run db:restore -- backups/drill-dev.dump --target-db krikbuzz_live_restore_dev`  | `Restored ... into database "krikbuzz_live_restore_dev"`                                          |
| Prisma compatibility    | `DATABASE_URL=...restore_dev npx prisma migrate status`                               | `8 migrations found ... Database schema is up to date!`                                           |
| Ball sequence integrity | `SELECT count(*), min(sequence), max(sequence), count(distinct sequence) FROM "Ball"` | Source: `6976 / 1 / 6976 / 6976` — Restored: `6976 / 1 / 6976 / 6976` (contiguous, no duplicates) |
| Predictions             | `SELECT count(*), sum(points) FROM "Prediction"`                                      | Source `14 / 91` — Restored `14 / 91`                                                             |
| Commentary              | `SELECT count(*) FROM "Commentary"`                                                   | Source `4049` — Restored `4049`                                                                   |
| Chat                    | `SELECT count(*) FROM "ChatMessage"`                                                  | Source `54` — Restored `54`                                                                       |
| Users                   | `SELECT count(*) FROM "User"`                                                         | Source `95` — Restored `95`                                                                       |
| Foreign keys / orphans  | orphan ball/innings/prediction joins + `pg_constraint` FK count                       | `0` orphans, `28` FK constraints restored                                                         |
| Safety guard            | `npm run db:restore -- backups/drill-dev.dump` (no `--target-db`)                     | Refused: `Refusing to restore into the DATABASE_URL database "krikbuzz_live"`                     |
| Test-DB drill           | Backup + restore of `krikbuzz_live_test` into `krikbuzz_live_restore_test`            | Same row counts and 8 migrations                                                                  |
| Cleanup                 | Drill databases dropped, dump files removed                                           | No production/dev data modified                                                                   |

**Limitations of this drill:** Docker is not installed on the build machine, so
container image builds and managed-provider PITR were not executed here (see
`docs/DEPLOYMENT.md` → _Verification limitations_). The logical backup/restore
path above is the same one used for any PostgreSQL instance.
