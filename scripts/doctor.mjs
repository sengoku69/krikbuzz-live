#!/usr/bin/env node
/**
 * Project diagnostic: `npm run doctor`.
 * Reports Node/npm versions, PostgreSQL connectivity and database name, Prisma
 * availability, Redis availability, required environment variables (names only,
 * never values) and port availability. Never prints secrets.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();

function loadDotEnv() {
  const file = path.join(root, '.env');
  const vars = {};
  if (!existsSync(file)) return vars;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return vars;
}

const dotenv = loadDotEnv();
const env = { ...dotenv, ...process.env };

function checkPort(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

async function main() {
  const results = [];
  const ok = (label, detail = '') => results.push({ level: 'ok', label, detail });
  const warn = (label, detail = '') => results.push({ level: 'warn', label, detail });
  const fail = (label, detail = '') => results.push({ level: 'fail', label, detail });

  ok('Node.js', process.version);
  const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  ok('npm', npm.status === 0 ? npm.stdout.trim() : 'unavailable');

  // Environment variables (names only, never values)
  for (const key of ['DATABASE_URL', 'JWT_SECRET']) {
    if (env[key]) {
      const note = key === 'JWT_SECRET' ? ` (length ${env[key].length})` : '';
      ok(`env ${key}`, `set${note}`);
    } else {
      fail(`env ${key}`, 'missing — copy .env.example to .env and fill it in');
    }
  }
  for (const key of ['REDIS_URL', 'ADMIN_PASSWORD', 'AI_API_KEY']) {
    ok(`env ${key}`, env[key] ? 'set' : 'not set (optional)');
  }

  // PostgreSQL connectivity + database name
  if (env.DATABASE_URL) {
    let dbInfo = 'unparseable DATABASE_URL';
    try {
      const url = new URL(env.DATABASE_URL);
      dbInfo = `${url.hostname}:${url.port || 5432}/${url.pathname.replace(/^\//, '')}`;
    } catch {
      // keep message
    }
    try {
      const pg = (await import('pg')).default;
      const client = new pg.Client({
        connectionString: env.DATABASE_URL,
        connectionTimeoutMillis: 3000,
      });
      await client.connect();
      const res = await client.query('SELECT current_database() AS db');
      await client.end();
      ok('PostgreSQL', `connected to ${dbInfo} (database: ${res.rows[0]?.db})`);
    } catch (err) {
      fail(
        'PostgreSQL',
        `cannot connect to ${dbInfo}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Prisma
  const prismaInstalled =
    existsSync(path.join(root, 'node_modules', 'prisma')) &&
    existsSync(path.join(root, 'node_modules', '@prisma', 'client'));
  if (!prismaInstalled) {
    fail('Prisma', 'not installed — run npm install');
  } else {
    const generated = existsSync(
      path.join(root, 'apps', 'server', 'src', 'generated', 'prisma', 'client.ts'),
    );
    if (generated) ok('Prisma', 'CLI + client installed, client generated');
    else warn('Prisma', 'installed but client not generated — run npm run db:generate');
  }

  // Redis
  const redisUrl = env.REDIS_URL || 'redis://127.0.0.1:6379';
  try {
    const url = new URL(redisUrl);
    const port = Number(url.port || 6379);
    const reachable = await checkPort(port, url.hostname);
    if (reachable) ok('Redis', `reachable at ${url.hostname}:${port}`);
    else
      warn(
        'Redis',
        `not reachable at ${url.hostname}:${port} — realtime runs DEGRADED (run npm run redis:up or npm run docker:up)`,
      );
  } catch {
    warn('Redis', 'REDIS_URL is not a valid URL');
  }

  // Ports
  for (const port of [3000, 4000]) {
    const inUse = await checkPort(port);
    if (inUse) warn(`Port ${port}`, 'already in use');
    else ok(`Port ${port}`, 'available');
  }

  let failures = 0;
  for (const r of results) {
    const icon = r.level === 'ok' ? '✓' : r.level === 'warn' ? '!' : '✗';
    if (r.level === 'fail') failures += 1;
    console.log(`${icon} ${r.label.padEnd(22)} ${r.detail}`);
  }
  console.log(
    failures === 0
      ? '\nDoctor: no blocking issues found.'
      : `\nDoctor: ${failures} blocking issue(s) found.`,
  );
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('Doctor failed:', err);
  process.exit(1);
});
