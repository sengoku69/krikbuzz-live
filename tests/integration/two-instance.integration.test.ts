import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase, TEST_DATABASE_URL } from '../support/helpers.js';
import {
  connectClient,
  expectUpgradeRejected,
  waitUntil,
  type TestClient,
} from '../support/realtime.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

/**
 * Two-instance distributed realtime test.
 *
 * Spawns two independent API processes (A on 4101, B on 4102) that share one
 * PostgreSQL test database and one Redis instance. Only instance A runs the
 * simulator worker (single leader via the PostgreSQL advisory lock); balls
 * persisted by A are published to Redis and received by clients connected to
 * both A and B.
 */
const PORT_A = 4101;
const PORT_B = 4102;
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const SERVER_ENTRY = 'apps/server/src/server.ts';

let prisma: PrismaClient;
const processes: ChildProcess[] = [];

function startInstance(
  port: number,
  options: { autostart: boolean; intervalMs?: number },
): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', SERVER_ENTRY], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      PORT: String(port),
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      CORS_ORIGINS: 'http://localhost:3000',
      REDIS_URL,
      SIMULATOR_AUTOSTART: options.autostart ? 'true' : 'false',
      SIMULATION_INTERVAL_MS: String(options.intervalMs ?? 1000),
      SIMULATOR_LOCK_KEY: '727555',
      REALTIME_RECONCILE_INTERVAL_MS: '500',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  processes.push(child);
  // Readiness is detected via HTTP health (logs are quiet in test mode).
  return new Promise((resolve, reject) => {
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Instance on ${port} did not start:\n${out}`));
      }
    }, 20_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Instance on ${port} exited with ${code}:\n${out}`));
      }
    });
    void waitForHttp(`http://127.0.0.1:${port}/api/health`, 18_000)
      .then(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(child);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`${(err as Error).message}\n${out}`));
        }
      });
  });
}

async function stopInstance(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  });
}

async function waitForHttp(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
});

afterEach(async () => {
  for (const child of processes.splice(0)) await stopInstance(child);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('two API instances sharing PostgreSQL + Redis', () => {
  it('fans out a ball committed on instance A to clients on both instances without duplicates', async () => {
    const instanceA = await startInstance(PORT_A, { autostart: true, intervalMs: 700 });
    const instanceB = await startInstance(PORT_B, { autostart: false });

    await waitForHttp(`http://127.0.0.1:${PORT_A}/api/health`);
    await waitForHttp(`http://127.0.0.1:${PORT_B}/api/health`);

    // Both instances report healthy realtime transport.
    const readyA = await (await fetch(`http://127.0.0.1:${PORT_A}/api/health/ready`)).json();
    const readyB = await (await fetch(`http://127.0.0.1:${PORT_B}/api/health/ready`)).json();
    expect(readyA.status).toBe('ok');
    expect(readyB.status).toBe('ok');
    expect(readyB.checks.redisSubscriber).toBe('ok');

    // Clients on both instances (each connected to its own server).
    const clientA = await connectClient(PORT_A, 'demo', 0);
    const clientB = await connectClient(PORT_B, 'demo', 0);
    try {
      await clientA.waitForStatus('live');
      await clientB.waitForStatus('live');

      // The simulator on instance A persists and publishes balls.
      const before = await prisma.ball.count();
      await waitUntil(async () => (await prisma.ball.count()) >= before + 4, 10_000);

      // Both clients receive the same live balls (at least the 4 we waited for).
      await clientA.waitForBalls(4, 5000);
      await clientB.waitForBalls(4, 5000);
      // Wait until both have caught up to the persisted sequence so their
      // observed lists are comparable.
      const dbCount = await prisma.ball.count({ where: { matchId: 'demo' } });
      await clientA.waitForBalls(dbCount, 5000);
      await clientB.waitForBalls(dbCount, 5000);

      const seqsA = clientA.balls.map((b) => b.seq);
      const seqsB = clientB.balls.map((b) => b.seq);
      const expected = Array.from({ length: dbCount }, (_, i) => i + 1);
      expect(seqsA.slice(0, dbCount)).toEqual(expected);
      expect(seqsB.slice(0, dbCount)).toEqual(expected);
      // No duplicates on either side.
      expect(new Set(seqsA).size).toBe(seqsA.length);
      expect(new Set(seqsB).size).toBe(seqsB.length);

      // The persisted sequence increased exactly once per ball (no double
      // processing by the second instance).
      const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
      expect(match.sequence).toBeGreaterThanOrEqual(4);
      const dbSeqs = (
        await prisma.ball.findMany({ where: { matchId: 'demo' }, orderBy: { sequence: 'asc' } })
      ).map((b) => b.sequence);
      expect(dbSeqs).toEqual(dbSeqs.map((_, i) => i + 1));

      // Both instances agree on the persisted sequence.
      const matchA = (await (await fetch(`http://127.0.0.1:${PORT_A}/api/matches/demo`)).json())
        .match;
      const matchB = (await (await fetch(`http://127.0.0.1:${PORT_B}/api/matches/demo`)).json())
        .match;
      expect(matchA.sequence).toBe(matchB.sequence);
      expect(matchA.currentScore).toBe(matchB.currentScore);
    } finally {
      clientA.close();
      clientB.close();
    }

    // Exactly one simulator worker exists across both instances: instance B
    // has autostart disabled, and the advisory lock prevents a second worker.
    // Stopping A's simulator would let B take over only if B had a worker.
    void instanceA;
    void instanceB;
  }, 40_000);

  it('prevents two simulator workers when both instances autostart', async () => {
    const instanceA = await startInstance(PORT_A, { autostart: true, intervalMs: 500 });
    const instanceB = await startInstance(PORT_B, { autostart: true, intervalMs: 500 });
    await waitForHttp(`http://127.0.0.1:${PORT_A}/api/health`);
    await waitForHttp(`http://127.0.0.1:${PORT_B}/api/health`);

    // Wait a few intervals: if both workers ran, sequences would collide or
    // balls would be produced twice as fast / transaction conflicts would occur.
    await waitUntil(async () => (await prisma.ball.count()) >= 4, 10_000);
    const balls = await prisma.ball.findMany({
      where: { matchId: 'demo' },
      orderBy: { sequence: 'asc' },
    });
    const seqs = balls.map((b) => b.sequence);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));

    // The database's persisted sequence equals the ball count (no gaps, no duplicates).
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.sequence).toBe(balls.length);

    // Only one instance reports the worker running in its own process.
    const readyA = await (await fetch(`http://127.0.0.1:${PORT_A}/api/health/ready`)).json();
    const readyB = await (await fetch(`http://127.0.0.1:${PORT_B}/api/health/ready`)).json();
    const running = [readyA.checks.simulator, readyB.checks.simulator].filter(
      (s) => s === 'ok',
    ).length;
    expect(running).toBe(1);
    void instanceA;
    void instanceB;
  }, 40_000);

  it('rejects unknown match ids on the WebSocket endpoint of a spawned instance', async () => {
    await startInstance(PORT_A, { autostart: false });
    await waitForHttp(`http://127.0.0.1:${PORT_A}/api/health`);
    expect(await expectUpgradeRejected(PORT_A, '/ws?matchId=nope&since=0')).toBe(404);
  }, 30_000);
});

export type { TestClient };
