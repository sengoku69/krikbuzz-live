import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryInput } from '@krikbuzz/shared';
import { createTestPrisma, resetDatabase } from '../support/helpers.js';
import { createClient } from 'redis';
import {
  REDIS_URL,
  connectClient,
  startTestRealtimeServer,
  waitUntil,
  type TestRealtimeServer,
} from '../support/realtime.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';
import { RedisBallEventBus } from '../../apps/server/src/websocket/websocket.publisher.js';
import { BallFeedHub } from '../../apps/server/src/websocket/websocket.registry.js';
import type { BallEvent } from '@krikbuzz/shared';
import type { WebSocket } from 'ws';

let prisma: PrismaClient;
let server: TestRealtimeServer;

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
  server = await startTestRealtimeServer(prisma, { reconcileIntervalMs: 150 });
});

afterEach(async () => {
  await server.close();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const normal = (battingRuns: number): DeliveryInput => ({ kind: 'NORMAL', battingRuns });

describe('Redis failure recovery and reconciliation', () => {
  it('recovers a ball persisted while Redis publishing was unavailable', async () => {
    await processDelivery(prisma, { matchId: 'demo', delivery: normal(1) });
    const client = await connectClient(server.port, 'demo', 0);
    try {
      await client.waitForStatus('live');
      expect(client.balls.map((b) => b.seq)).toEqual([1]);

      // Simulate a Redis outage: publishing is dropped, but PostgreSQL still
      // persists the ball. The periodic reconciliation must recover it.
      const original = server.bus.publish.bind(server.bus);
      server.bus.publish = async () => undefined;
      await processDelivery(prisma, { matchId: 'demo', delivery: normal(4) }); // seq 2 — not published
      await processDelivery(prisma, { matchId: 'demo', delivery: normal(6) }); // seq 3 — not published
      server.bus.publish = original;

      await client.waitForBalls(3, 5000);
      expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    } finally {
      client.close();
    }
  });

  it('the simulator keeps persisting while the event bus publish fails', async () => {
    const failingBus = new RedisBallEventBus({ url: 'redis://127.0.0.1:6390' });
    // Do not start the failing bus; it has no ready publisher, so publish is a no-op.
    const hub = new BallFeedHub({
      replay: {
        getHighWater: async () => 0,
        fetchRange: async () => [],
        matchExists: async () => true,
      },
      bus: failingBus,
    });
    void hub;
    // Persistence never depends on the bus: deliveries still commit.
    const ball = await processDelivery(prisma, { matchId: 'demo', delivery: normal(4) });
    expect(ball.sequence).toBe(1);
    expect(await prisma.ball.count()).toBe(1);
    await failingBus.close();
  });
});

describe('Redis connection recovery', () => {
  it('reconnects and resubscribes after the Redis pub/sub connection is killed', async () => {
    await processDelivery(prisma, { matchId: 'demo', delivery: normal(1) });
    const client = await connectClient(server.port, 'demo', 0);
    try {
      await client.waitForStatus('live');
      expect(client.balls.map((b) => b.seq)).toEqual([1]);

      // Simulate a Redis connection drop by killing pub/sub clients from the
      // server side. node-redis reconnects with backoff and resubscribes the
      // pattern channel automatically.
      const admin = createClient({ url: REDIS_URL });
      admin.on('error', () => undefined);
      await admin.connect();
      try {
        await admin.sendCommand(['CLIENT', 'KILL', 'TYPE', 'pubsub']);
      } finally {
        await admin.quit();
      }
      await new Promise((r) => setTimeout(r, 400));
      await waitUntil(() => server.bus.isSubscriberReady(), 8000);
      await new Promise((r) => setTimeout(r, 300));

      // A ball committed after recovery is fanned out live over Redis again.
      await processDelivery(prisma, { matchId: 'demo', delivery: normal(4) });
      await client.waitForBalls(2, 5000);
      expect(client.balls.map((b) => b.seq)).toEqual([1, 2]);
      expect(client.balls[1]!.ball).toMatchObject({ sequence: 2, totalRuns: 4 });
    } finally {
      client.close();
    }
  }, 20_000);
});

describe('slow consumer protection', () => {
  it('closes a connection whose outbound buffer exceeds the limit', async () => {
    // Build a hub with a tiny buffer limit and a fake slow socket.
    const received: string[] = [];
    let closed = false;
    const fakeWs = {
      readyState: 1,
      OPEN: 1,
      bufferedAmount: 10 * 1024 * 1024, // 10MB queued — over the limit
      send: (data: string) => received.push(data),
      close: () => {
        closed = true;
      },
      terminate: () => {
        closed = true;
      },
    } as unknown as WebSocket;

    const ball: BallEvent = {
      id: 'b1',
      matchId: 'demo',
      inningsId: 'i1',
      sequence: 1,
      cycleNumber: 1,
      overNumber: 1,
      deliveryNumber: 1,
      battingRuns: 1,
      extras: 0,
      totalRuns: 1,
      isLegal: true,
      extraType: null,
      wicketType: null,
      strikerId: null,
      nonStrikerId: null,
      bowlerId: null,
      dismissedBatterId: null,
      label: '1',
      createdAt: new Date().toISOString(),
    };

    const hub = new BallFeedHub({
      replay: {
        getHighWater: async () => 0,
        fetchRange: async () => [],
        matchExists: async () => true,
      },
      bus: {
        publish: async () => undefined,
        subscribe: async () => undefined,
        isPublisherReady: () => true,
        isSubscriberReady: () => true,
        isDegraded: () => false,
        close: async () => undefined,
      },
      maxBufferedBytes: 1024,
    });
    await hub.start();
    const client = {
      id: 'slow-1',
      ws: fakeWs,
      matchId: 'demo',
      since: 0,
      lastSentSeq: 0,
      state: 'live' as const,
      buffer: [],
      isAlive: true,
      messageTimes: [],
      connectedAt: Date.now(),
      deliveredCount: 0,
      chain: Promise.resolve(),
      syncing: false,
    };
    hub.addClient(client);
    await new Promise((r) => setTimeout(r, 50));
    hub.deliverLive('demo', { type: 'ball', seq: 1, ball });
    await waitUntil(() => closed, 1000);
    expect(client.closedForSlowness).toBe(true);
    expect(received).toHaveLength(0);
    hub.closeAll();
  });
});
