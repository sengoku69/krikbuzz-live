#!/usr/bin/env node
/**
 * Local Redis helper for development (no Docker required).
 *
 *   node scripts/redis-local.mjs up     start the local portable Redis (if present) or print guidance
 *   node scripts/redis-local.mjs down   stop the local Redis started by this script
 *   node scripts/redis-local.mjs status ping the configured REDIS_URL
 *
 * Resolution order for the binary:
 *   1. REDIS_SERVER_BIN environment variable
 *   2. redis-server on PATH
 *   3. .local/redis/<extracted>/redis-server.exe (portable Windows build)
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const localRedisDir = path.join(root, '.local', 'redis');
const dataDir = path.join(localRedisDir, 'data');
const logFile = path.join(localRedisDir, 'redis.log');
const pidFile = path.join(localRedisDir, 'redis.pid');
const port = process.env.REDIS_PORT ?? '6379';

function findBinary(name) {
  if (process.env.REDIS_SERVER_BIN && existsSync(process.env.REDIS_SERVER_BIN)) {
    return process.env.REDIS_SERVER_BIN;
  }
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], {
    encoding: 'utf8',
  });
  if (which.status === 0 && which.stdout.trim()) {
    return which.stdout.split(/\r?\n/)[0].trim();
  }
  if (existsSync(localRedisDir)) {
    for (const entry of readdirSync(localRedisDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(
        localRedisDir,
        entry.name,
        process.platform === 'win32' ? 'redis-server.exe' : 'redis-server',
      );
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function findCli() {
  const server = findBinary('redis-server');
  if (!server) return null;
  const dir = path.dirname(server);
  const cli = path.join(dir, process.platform === 'win32' ? 'redis-cli.exe' : 'redis-cli');
  return existsSync(cli) ? cli : null;
}

function ping() {
  const cli = findCli();
  if (!cli) return null;
  const res = spawnSync(cli, ['-h', '127.0.0.1', '-p', port, 'ping'], { encoding: 'utf8' });
  return res.status === 0 && res.stdout.includes('PONG');
}

function up() {
  if (ping()) {
    console.log(`Redis is already running on 127.0.0.1:${port}.`);
    return;
  }
  const bin = findBinary('redis-server');
  if (!bin) {
    console.error(
      [
        'Redis is not installed and no local portable build was found.',
        '',
        'Options:',
        '  1. Docker:  npm run docker:up   (starts PostgreSQL + Redis)',
        '  2. Windows portable build: download Redis-*-Windows-x64-msys2.zip from',
        '     https://github.com/redis-windows/redis-windows/releases and extract it to .local/redis/',
        '  3. Install Redis/Memurai and put redis-server on PATH',
        '  4. WSL: sudo apt install redis-server && redis-server --daemonize yes',
      ].join('\n'),
    );
    process.exit(1);
  }
  mkdirSync(dataDir, { recursive: true });
  const child = spawn(
    bin,
    [
      '--port',
      port,
      '--bind',
      '127.0.0.1',
      '--save',
      '',
      '--appendonly',
      'no',
      '--dir',
      dataDir,
      '--logfile',
      logFile,
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  // Wait briefly for the server to accept connections.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (ping()) {
      console.log(`Redis started on 127.0.0.1:${port} (pid ${child.pid}).`);
      return;
    }
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},150)']);
  }
  console.error('Redis did not respond to PING. Check .local/redis/redis.log');
  process.exit(1);
}

function down() {
  const cli = findCli();
  if (cli && ping()) {
    spawnSync(cli, ['-h', '127.0.0.1', '-p', port, 'shutdown', 'nosave'], { encoding: 'utf8' });
  }
  if (existsSync(pidFile)) rmSync(pidFile, { force: true });
  console.log('Redis stopped.');
}

function status() {
  if (ping()) {
    console.log(`Redis is running on 127.0.0.1:${port}.`);
  } else {
    console.log(`Redis is not reachable on 127.0.0.1:${port}.`);
    process.exitCode = 1;
  }
}

const command = process.argv[2] ?? 'status';
if (command === 'up') up();
else if (command === 'down') down();
else status();
