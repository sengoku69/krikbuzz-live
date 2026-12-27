#!/usr/bin/env node
/**
 * PostgreSQL logical restore (Phase 7 — backup & disaster recovery).
 *
 *   npm run db:restore -- backups/krikbuzz_live_test-....dump --target-db krikbuzz_live_restore_test
 *   npm run db:restore -- backups/prod.dump --target-url postgresql://user:pass@host:5432/newdb
 *
 * SAFETY: restoring overwrites the target database's objects, so the script
 * refuses to run against the database named in DATABASE_URL unless
 * `--allow-target-db` is passed explicitly. For recovery drills always restore
 * into a NEW, isolated database (e.g. `krikbuzz_live_restore_test`) — never
 * into the production database.
 *
 * Uses `pg_restore` on PATH or `PG_BIN`. The target database must already
 * exist (create it first with `createdb` / `psql -c "CREATE DATABASE ..."`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function loadEnv() {
  if (process.env.DATABASE_URL) return;
  try {
    const { config } = require('dotenv');
    config({ path: path.resolve('.env'), quiet: true });
  } catch {
    // ignore
  }
}

async function main() {
  loadEnv();
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && !a.startsWith('postgres'));
  const targetUrlFlagIndex = args.indexOf('--target-url');
  const targetUrlFlag = targetUrlFlagIndex >= 0 ? args[targetUrlFlagIndex + 1] : null;
  const targetDbFlagIndex = args.indexOf('--target-db');
  const targetDbFlag = targetDbFlagIndex >= 0 ? args[targetDbFlagIndex + 1] : null;
  const allowTargetDb = args.includes('--allow-target-db');

  if (!file) {
    console.error(
      'Usage: npm run db:restore -- <backup.dump> (--target-db <name> | --target-url <url>) [--allow-target-db]',
    );
    process.exit(1);
  }
  if (!existsSync(file)) {
    console.error(`Backup file not found: ${file}`);
    process.exit(1);
  }
  const baseUrl = process.env.DATABASE_URL;
  if (!baseUrl) {
    console.error('DATABASE_URL is not set (environment or .env).');
    process.exit(1);
  }
  let targetUrl;
  if (targetUrlFlag) {
    targetUrl = targetUrlFlag;
  } else {
    const url = new URL(baseUrl);
    if (targetDbFlag) url.pathname = `/${targetDbFlag}`;
    targetUrl = url.toString();
  }
  const parsed = new URL(targetUrl);
  const targetDb = parsed.pathname.replace(/^\//, '');
  const baseDb = new URL(baseUrl).pathname.replace(/^\//, '');
  if (targetDb === baseDb && !allowTargetDb) {
    console.error(
      `Refusing to restore into the DATABASE_URL database "${targetDb}".\n` +
        'Restore into an isolated database with --target-db <newdb>, or pass --allow-target-db if you are certain.',
    );
    process.exit(1);
  }

  const pgRestore = process.env.PG_RESTORE_BIN
    ? process.env.PG_RESTORE_BIN
    : process.env.PG_BIN
      ? path.join(
          process.env.PG_BIN,
          process.platform === 'win32' ? 'pg_restore.exe' : 'pg_restore',
        )
      : 'pg_restore';

  const result = spawnSync(
    pgRestore,
    [
      '--no-owner',
      '--no-privileges',
      '--clean',
      '--if-exists',
      '--exit-on-error',
      '--host',
      parsed.hostname,
      '--port',
      parsed.port || '5432',
      '--username',
      decodeURIComponent(parsed.username),
      '--dbname',
      targetDb,
      file,
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, PGPASSWORD: decodeURIComponent(parsed.password) },
    },
  );
  if (result.error) {
    console.error(
      `Could not run pg_restore (${pgRestore}): ${result.error.message}\nSet PG_BIN to the PostgreSQL bin directory or add pg_restore to PATH.`,
    );
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`pg_restore exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
  console.log(`Restored ${file} into database "${targetDb}".`);
}

main().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});
