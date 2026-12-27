#!/usr/bin/env node
/**
 * PostgreSQL logical backup (Phase 7 — backup & disaster recovery).
 *
 *   npm run db:backup                     # custom-format dump into backups/
 *   npm run db:backup -- --out backups/my.dump
 *   DATABASE_URL=postgresql://... npm run db:backup
 *
 * Produces a `pg_dump --format=custom` archive (compressed, restorable with
 * `pg_restore` / `npm run db:restore`). Uses the local `pg_dump` on PATH or
 * `PG_BIN` (directory containing pg_dump), e.g. `PG_BIN=D:/PostgreSQL18/bin`.
 *
 * The password is passed through the `PGPASSWORD` environment variable (never
 * on the command line) so it is not visible in process listings. Never commit
 * backup files — `backups/` is gitignored.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';

const require = createRequire(import.meta.url);

function loadEnv() {
  if (process.env.DATABASE_URL) return;
  try {
    // Reuse the project's dotenv loader from the root .env.
    const { config } = require('dotenv');
    config({ path: path.resolve('.env'), quiet: true });
  } catch {
    // ignore — DATABASE_URL may be provided via the environment
  }
}

async function main() {
  loadEnv();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set (environment or .env).');
    process.exit(1);
  }
  const parsed = new URL(databaseUrl);
  const database = parsed.pathname.replace(/^\//, '');
  const args = process.argv.slice(2);
  let outIndex = args.indexOf('--out');
  const outFile =
    outIndex >= 0 && args[outIndex + 1]
      ? args[outIndex + 1]
      : path.join('backups', `${database}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);

  mkdirSync(path.dirname(outFile), { recursive: true });
  const pgDump = process.env.PG_DUMP_BIN
    ? process.env.PG_DUMP_BIN
    : process.env.PG_BIN
      ? path.join(process.env.PG_BIN, process.platform === 'win32' ? 'pg_dump.exe' : 'pg_dump')
      : 'pg_dump';

  const result = spawnSync(
    pgDump,
    [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      '--host',
      parsed.hostname,
      '--port',
      parsed.port || '5432',
      '--username',
      decodeURIComponent(parsed.username),
      '--dbname',
      database,
      '--file',
      outFile,
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, PGPASSWORD: decodeURIComponent(parsed.password) },
    },
  );
  if (result.error) {
    console.error(
      `Could not run pg_dump (${pgDump}): ${result.error.message}\nSet PG_BIN to the PostgreSQL bin directory or add pg_dump to PATH.`,
    );
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`pg_dump exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
  if (!existsSync(outFile)) {
    console.error(`Backup file was not created: ${outFile}`);
    process.exit(1);
  }
  console.log(`Backup written to ${outFile}`);
}

main().catch((err) => {
  console.error('Backup failed:', err);
  process.exit(1);
});
