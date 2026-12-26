import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryInput } from '@krikbuzz/shared';
import { createTestPrisma, resetDatabase, TEST_DATABASE_URL } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import {
  SimulatorService,
  type SimulatorServiceOptions,
} from '../../apps/server/src/modules/simulator/simulator.service.js';
import {
  getSimulatorRuntime,
  resetSimulatorRuntime,
} from '../../apps/server/src/modules/simulator/simulator.state.js';
import { SimulatorWorkerLock } from '../../apps/server/src/modules/simulator/worker-lock.js';
import { generateDelivery, mulberry32 } from '../../apps/server/src/modules/simulator/generator.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

let prisma: PrismaClient;
const activeServices: SimulatorService[] = [];

const TEST_LOCK_KEY = 727999;

function makeService(overrides: Partial<SimulatorServiceOptions> = {}): SimulatorService {
  const service = new SimulatorService({
    prisma,
    databaseUrl: TEST_DATABASE_URL,
    intervalMs: 60,
    minIntervalMs: 20,
    lockKey: TEST_LOCK_KEY,
    ...overrides,
  });
  activeServices.push(service);
  return service;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await sleep(25);
  }
  throw new Error('waitFor timed out');
}

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  resetSimulatorRuntime();
});

afterEach(async () => {
  for (const service of activeServices.splice(0)) {
    await service.stop();
  }
  resetSimulatorRuntime();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('deterministic delivery generator', () => {
  it('produces the same sequence for the same seed', () => {
    const a = Array.from({ length: 50 }, () => generateDelivery(mulberry32(12345)));
    const b = Array.from({ length: 50 }, () => generateDelivery(mulberry32(12345)));
    expect(a).toEqual(b);
  });

  it('produces a varied, valid mix of outcomes', () => {
    const rng = mulberry32(42);
    const deliveries = Array.from({ length: 400 }, () => generateDelivery(rng));
    const kinds = new Set(deliveries.map((d) => d.kind));
    expect(kinds.has('NORMAL')).toBe(true);
    expect(kinds.has('WIDE')).toBe(true);
    expect(kinds.has('NO_BALL')).toBe(true);
    expect(kinds.has('BYE')).toBe(true);
    expect(kinds.has('LEG_BYE')).toBe(true);
    expect(deliveries.some((d) => d.wicketType)).toBe(true);
    expect(deliveries.some((d) => d.battingRuns === 4)).toBe(true);
    expect(deliveries.some((d) => d.battingRuns === 6)).toBe(true);
  });

  it('only emits valid cricket deliveries (every one passes the engine)', async () => {
    const { validateDelivery } = await import('@krikbuzz/cricket-engine');
    const rng = mulberry32(7);
    for (let i = 0; i < 500; i += 1) {
      expect(() => validateDelivery(generateDelivery(rng))).not.toThrow();
    }
  });
});

describe('SimulatorService lifecycle', () => {
  it('starts automatically, acquires the worker lock and persists deliveries on the interval', async () => {
    await ensureDemoData(prisma);
    const service = makeService({ intervalMs: 60 });
    await service.start();

    expect(service.isStopped).toBe(false);
    expect(getSimulatorRuntime().running).toBe(true);

    await waitFor(async () => (await prisma.ball.count({ where: { matchId: 'demo' } })) >= 3);

    const balls = await prisma.ball.findMany({
      where: { matchId: 'demo' },
      orderBy: { sequence: 'asc' },
    });
    expect(balls.length).toBeGreaterThanOrEqual(3);
    expect(balls.map((b) => b.sequence)).toEqual(balls.map((_, i) => i + 1));

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.status).toBe('LIVE');
    expect(match.sequence).toBe(balls.length);
  });

  it('never runs overlapping deliveries', async () => {
    await ensureDemoData(prisma);
    let inFlight = 0;
    let maxInFlight = 0;
    const service = makeService({
      intervalMs: 25,
      generate: () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        inFlight -= 1;
        return { kind: 'NORMAL', battingRuns: 1 };
      },
    });
    await service.start();

    await waitFor(async () => (await prisma.ball.count({ where: { matchId: 'demo' } })) >= 5);
    expect(maxInFlight).toBe(1);

    const sequences = (
      await prisma.ball.findMany({ where: { matchId: 'demo' }, orderBy: { sequence: 'asc' } })
    ).map((b) => b.sequence);
    expect(sequences).toEqual(sequences.map((_, i) => i + 1));
  });

  it('supports pause and resume through the shared pipeline', async () => {
    await ensureDemoData(prisma);
    const service = makeService({ intervalMs: 60 });
    await service.start();
    await waitFor(async () => (await prisma.ball.count({ where: { matchId: 'demo' } })) >= 1);

    const paused = await service.execute('demo', 'pause');
    expect(paused.simulator.paused).toBe(true);
    const countAtPause = await prisma.ball.count({ where: { matchId: 'demo' } });

    await sleep(250);
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(countAtPause);

    const resumed = await service.execute('demo', 'resume');
    expect(resumed.simulator.paused).toBe(false);
    expect(resumed.ball?.sequence).toBe(countAtPause + 1);
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(countAtPause + 1);
  });

  it('manual step produces exactly one delivery immediately', async () => {
    await ensureDemoData(prisma);
    const service = makeService({ intervalMs: 5000 });
    await service.start();

    const first = await service.execute('demo', 'step');
    expect(first.action).toBe('step');
    expect(first.ball?.sequence).toBe(1);
    expect(first.simulator.lastSequence).toBe(1);

    const second = await service.execute('demo', 'step');
    expect(second.ball?.sequence).toBe(2);

    // With a 5s interval no automatic delivery fires in the next 200ms.
    await sleep(200);
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(2);
  });

  it('status action reports live state without producing a ball', async () => {
    await ensureDemoData(prisma);
    const service = makeService({ intervalMs: 5000 });
    await service.start();
    const status = await service.execute('demo', 'status');
    expect(status.action).toBe('status');
    expect(status.ball).toBeNull();
    expect(status.simulator).toMatchObject({ running: true, paused: false, intervalMs: 5000 });
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(0);
  });

  it('returns 404-style errors for unknown and non-demo matches', async () => {
    await ensureDemoData(prisma);
    const service = makeService({ intervalMs: 5000 });
    await service.start();
    await expect(service.execute('unknown', 'status')).rejects.toThrow(/not found/i);
    await expect(service.execute('other', 'status')).rejects.toThrow(/not found/i);
  });

  it('retries safely when persistence fails and does not count the failed delivery', async () => {
    await ensureDemoData(prisma);
    let calls = 0;
    const service = makeService({
      intervalMs: 60,
      generate: () => {
        calls += 1;
        // First generated delivery is invalid → persistence rejects it.
        return calls === 1
          ? ({ kind: 'WIDE', battingRuns: 3 } as DeliveryInput)
          : { kind: 'NORMAL', battingRuns: 4 };
      },
    });
    await service.start();

    // The retry uses a fresh generation; wait until a valid ball lands.
    await waitFor(async () => (await prisma.ball.count({ where: { matchId: 'demo' } })) >= 1);
    const balls = await prisma.ball.findMany({
      where: { matchId: 'demo' },
      orderBy: { sequence: 'asc' },
    });
    expect(balls[0]!.sequence).toBe(1);
    expect(balls[0]!.totalRuns).toBe(4);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('keeps looping across match cycle completion', async () => {
    await ensureDemoData(prisma);
    let i = 0;
    const service = makeService({
      intervalMs: 60_000, // manual steps only; automatic timer never fires in the test
      generate: () => {
        i += 1;
        return i % 2 === 0
          ? { kind: 'NORMAL', battingRuns: 1 }
          : { kind: 'NORMAL', battingRuns: 0 };
      },
    });
    await service.start();

    let lastSequence = 0;
    for (let n = 0; n < 240; n += 1) {
      const res = await service.execute('demo', 'step');
      expect(res.ball!.sequence).toBe(lastSequence + 1);
      lastSequence = res.ball!.sequence;
    }
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.cycleNumber).toBe(2);
    expect(match.sequence).toBe(240);
    expect(match.result).not.toBeNull();
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(240);

    const next = await service.execute('demo', 'step');
    expect(next.ball!.sequence).toBe(241);
    expect(next.ball!.cycleNumber).toBe(2);
  }, 30_000);
});

describe('worker lock — single worker coordination', () => {
  it('allows only one lock holder at a time and releases on stop', async () => {
    const a = new SimulatorWorkerLock(TEST_DATABASE_URL, TEST_LOCK_KEY);
    const b = new SimulatorWorkerLock(TEST_DATABASE_URL, TEST_LOCK_KEY);

    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);
    expect(a.isHeld).toBe(true);
    expect(b.isHeld).toBe(false);

    await a.release();
    expect(a.isHeld).toBe(false);
    expect(await b.acquire()).toBe(true);
    await b.release();
  });

  it('prevents two SimulatorService instances from running simultaneously', async () => {
    await ensureDemoData(prisma);
    const first = makeService({ intervalMs: 60 });
    const second = makeService({ intervalMs: 60 });

    await first.start();
    await second.start();

    expect(getSimulatorRuntime().running).toBe(true);
    const status = await first.execute('demo', 'status');
    expect(status.simulator.running).toBe(true);

    // Stopping the first releases the lock; the second takes over via lock watch.
    await first.stop();
    await waitFor(async () => getSimulatorRuntime().running === true, 4000);
    expect(getSimulatorRuntime().running).toBe(true);
    const ball = await second.execute('demo', 'step');
    expect(ball.ball).not.toBeNull();
  });

  it('resumes from the persisted position after a restart', async () => {
    await ensureDemoData(prisma);
    const first = makeService({ intervalMs: 5000 });
    await first.start();
    await first.execute('demo', 'step');
    await first.execute('demo', 'step');
    await first.stop();

    const ballsBefore = await prisma.ball.count({ where: { matchId: 'demo' } });
    expect(ballsBefore).toBe(2);

    const second = makeService({ intervalMs: 5000 });
    await second.start();
    const res = await second.execute('demo', 'step');
    expect(res.ball?.sequence).toBe(3);
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(3);
    await second.stop();
  });
});

describe('delivery service direct checks', () => {
  it('processDelivery rejects invalid deliveries with ConflictError', async () => {
    await ensureDemoData(prisma);
    await expect(
      processDelivery(prisma, {
        matchId: 'demo',
        delivery: {
          kind: 'NO_BALL',
          battingRuns: 0,
          wicketType: 'BOWLED',
          dismissedBatter: 'STRIKER',
        },
      }),
    ).rejects.toThrow(/no-ball/i);
    expect(await prisma.ball.count()).toBe(0);
  });
});
