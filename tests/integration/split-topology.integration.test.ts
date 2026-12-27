import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { createTestPrisma, resetDatabase, TEST_DATABASE_URL } from '../support/helpers.js';
import { connectClient, waitUntil, type TestClient } from '../support/realtime.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

/**
 * Split production topology test.
 *
 * Spawns the standalone worker process (`worker.ts`: simulator + background
 * jobs, no HTTP API) and an API-only server (`server.ts` with
 * WORKERS_ENABLED=false, SIMULATOR_AUTOSTART=false) sharing one PostgreSQL
 * database and one Redis. Verifies that:
 *   - balls committed by the worker are published to Redis and reach WebSocket
 *     clients connected to the API instance immediately (not via polling);
 *   - ADMIN simulator actions sent to the API instance (pause / step / resume)
 *     are applied by the worker through the shared control row;
 *   - readiness on the API instance reports the worker's simulator via its
 *     heartbeat.
 */
const API_PORT = 4111;
const WORKER_HEALTH_PORT = 4110;
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const SERVER_ENTRY = 'apps/server/src/server.ts';
const WORKER_ENTRY = 'apps/server/src/worker.ts';
const LOCK_KEY = '727611';

let prisma: PrismaClient;
const processes: ChildProcess[] = [];
let client: TestClient | null = null;

function spawnProcess(
  entry: string,
  env: Record<string, string>,
  healthUrl: string,
  name: string,
): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', entry], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'warn',
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
      CORS_ORIGINS: 'http://localhost:3000',
      REDIS_URL,
      SIMULATOR_LOCK_KEY: LOCK_KEY,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  processes.push(child);
  return new Promise((resolve, reject) => {
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`${name} did not start:\n${out}`));
      }
    }, 20_000);
    const append = (chunk: Buffer) => {
      out += chunk.toString();
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`${name} exited with ${code}:\n${out}`));
      }
    });
    void waitForHttp(healthUrl, 18_000)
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

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  });
}

async function startTopology(intervalMs = 700): Promise<void> {
  await spawnProcess(
    WORKER_ENTRY,
    {
      WORKERS_ENABLED: 'true',
      SIMULATOR_AUTOSTART: 'true',
      SIMULATION_INTERVAL_MS: String(intervalMs),
      WORKER_HEALTH_PORT: String(WORKER_HEALTH_PORT),
    },
    `http://127.0.0.1:${WORKER_HEALTH_PORT}/health`,
    'worker',
  );
  await spawnProcess(
    SERVER_ENTRY,
    {
      PORT: String(API_PORT),
      WORKERS_ENABLED: 'false',
      SIMULATOR_AUTOSTART: 'false',
      SIMULATION_INTERVAL_MS: String(intervalMs),
      REALTIME_RECONCILE_INTERVAL_MS: '60000',
    },
    `http://127.0.0.1:${API_PORT}/api/health`,
    'api',
  );
  // Wait for the API instance to observe the worker heartbeat.
  await waitUntil(
    async () => {
      const res = await fetch(`http://127.0.0.1:${API_PORT}/api/health/ready`);
      const body = (await res.json()) as { checks?: { simulator?: string } };
      return body.checks?.simulator === 'ok';
    },
    10_000,
    200,
  );
}

async function adminToken(): Promise<string> {
  const user = await prisma.user.create({
    data: {
      name: 'Split Admin',
      email: 'split-admin@example.com',
      passwordHash: 'x',
      role: 'ADMIN',
    },
  });
  return jwt.sign(
    { role: user.role, name: user.name, email: user.email },
    'test-secret-that-is-at-least-32-characters-long',
    { subject: user.id, expiresIn: '1h', issuer: 'krikbuzz-live', audience: 'krikbuzz-web' },
  );
}

async function simulate(
  action: string,
  token: string,
): Promise<{
  status: number;
  body: {
    action?: string;
    ball?: { sequence: number } | null;
    simulator?: { running: boolean; paused: boolean };
  };
}> {
  const res = await fetch(`http://127.0.0.1:${API_PORT}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action }),
  });
  return { status: res.status, body: await res.json() };
}

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
});

afterEach(async () => {
  client?.close();
  client = null;
  for (const child of processes.splice(0)) await stopProcess(child);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('split topology: standalone worker + API-only server', () => {
  it('delivers worker-committed balls to API WebSocket clients live via Redis', async () => {
    await startTopology(700);
    client = await connectClient(API_PORT, 'demo', 0);
    await client.waitForStatus('live');

    const start = Date.now();
    await client.waitForBalls(3, 6000);
    const elapsed = Date.now() - start;

    const seqs = client.balls.map((b) => b.seq);
    expect(seqs.slice(0, 3)).toEqual([1, 2, 3]);
    // Redis fan-out is immediate; the API instance has reconciliation disabled
    // for this test (60s), so these balls can only have arrived via Redis.
    expect(elapsed).toBeLessThan(5000);
    for (const b of client.balls) {
      expect(b.at - Date.parse((b.ball as { createdAt: string }).createdAt)).toBeLessThan(1500);
    }
  }, 40_000);

  it('applies ADMIN pause / step / resume through the API against the remote worker', async () => {
    await startTopology(500);
    const token = await adminToken();

    // Wait for the worker to start producing deliveries, then pause.
    await waitUntil(
      async () => (await prisma.ball.count({ where: { matchId: 'demo' } })) >= 1,
      6000,
    );
    const paused = await simulate('pause', token);
    expect(paused.status).toBe(200);
    expect(paused.body.simulator).toMatchObject({ running: true, paused: true });

    // Worker observes the shared pause flag (500ms poll) and stops delivering.
    await new Promise((r) => setTimeout(r, 1200));
    const countAtPause = await prisma.ball.count({ where: { matchId: 'demo' } });
    await new Promise((r) => setTimeout(r, 1200));
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(countAtPause);

    const stepped = await simulate('step', token);
    expect(stepped.status).toBe(200);
    expect(stepped.body.ball?.sequence).toBe(countAtPause + 1);
    expect(stepped.body.simulator.paused).toBe(true);

    const resumed = await simulate('resume', token);
    expect(resumed.status).toBe(200);
    expect(resumed.body.simulator.paused).toBe(false);
    expect(resumed.body.ball?.sequence).toBe(countAtPause + 2);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.sequence).toBeGreaterThanOrEqual(countAtPause + 2);
  }, 40_000);

  it('reports simulator unavailable through the API when no worker is running', async () => {
    await spawnProcess(
      SERVER_ENTRY,
      {
        PORT: String(API_PORT),
        WORKERS_ENABLED: 'false',
        SIMULATOR_AUTOSTART: 'false',
      },
      `http://127.0.0.1:${API_PORT}/api/health`,
      'api',
    );
    const ready = await (await fetch(`http://127.0.0.1:${API_PORT}/api/health/ready`)).json();
    expect(ready.checks.simulator).toBe('unavailable');

    const token = await adminToken();
    const res = await simulate('step', token);
    expect(res.status).toBe(503);
  }, 30_000);
});
