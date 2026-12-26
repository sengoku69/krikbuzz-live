import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryInput } from '@krikbuzz/shared';
import { createTestPrisma, resetDatabase } from '../support/helpers.js';
import {
  connectClient,
  expectUpgradeRejected,
  startTestRealtimeServer,
  waitUntil,
  type TestRealtimeServer,
} from '../support/realtime.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

let prisma: PrismaClient;
let server: TestRealtimeServer;
const openClients: Array<{ close: () => void }> = [];

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
  server = await startTestRealtimeServer(prisma);
});

afterEach(async () => {
  for (const c of openClients.splice(0)) {
    try {
      c.close();
    } catch {
      // ignore
    }
  }
  await server.close();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const normal = (battingRuns: number, extra: Partial<DeliveryInput> = {}): DeliveryInput => ({
  kind: 'NORMAL',
  battingRuns,
  ...extra,
});

async function deliver(delivery: DeliveryInput) {
  return processDelivery(prisma, { matchId: 'demo', delivery });
}

async function connect(since = 0, matchId = 'demo', origin?: string) {
  const client = await connectClient(server.port, matchId, since, origin ? { origin } : {});
  openClients.push(client);
  return client;
}

describe('WebSocket ball feed — contract and ordering', () => {
  it('replays persisted balls from since=0 then streams live balls in order', async () => {
    for (let i = 0; i < 3; i += 1) await deliver(normal(i + 1));

    const client = await connect(0);
    await client.waitForStatus('live');
    expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3]);

    // Live delivery over Redis.
    await deliver(normal(4));
    await client.waitForBalls(4);
    expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);
    expect(client.balls[3]!.ball).toMatchObject({ sequence: 4, totalRuns: 4, label: '4' });

    // Assignment envelope check.
    const ballEvents = client.events.filter((e) => e.event.type === 'ball').map((e) => e.event);
    for (const ev of ballEvents) {
      if (ev.type !== 'ball') throw new Error('unexpected');
      expect(Object.keys(ev).sort()).toEqual(['ball', 'seq', 'type']);
      expect(ev.seq).toBe((ev.ball as { sequence: number }).sequence);
    }
  });

  it('replays only missed balls for since=N (100 → 101..105)', async () => {
    for (let i = 0; i < 5; i += 1) await deliver(normal(1));

    const client = await connect(3);
    await client.waitForStatus('live');
    expect(client.balls.map((b) => b.seq)).toEqual([4, 5]);

    await deliver(normal(2));
    await client.waitForBalls(3);
    expect(client.balls.map((b) => b.seq)).toEqual([4, 5, 6]);
  });

  it('sends a replay notice before missed balls and subscribed after', async () => {
    for (let i = 0; i < 4; i += 1) await deliver(normal(1));
    const client = await connect(1);
    await client.waitForStatus('live');
    const types = client.events.map((e) => e.event.type);
    expect(types[0]).toBe('replay');
    expect(types.slice(1, 4)).toEqual(['ball', 'ball', 'ball']);
    expect(types[4]).toBe('subscribed');
  });

  it('never sends a ball committed during replay out of order or twice', async () => {
    for (let i = 0; i < 5; i += 1) await deliver(normal(1));

    // Connect and immediately commit more balls while the replay is in flight.
    const client = await connect(0);
    await Promise.all([deliver(normal(2)), deliver(normal(3)), deliver(normal(4))]);

    await client.waitForBalls(8);
    const seqs = client.balls.map((b) => b.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('supports multiple clients with different since cursors', async () => {
    for (let i = 0; i < 4; i += 1) await deliver(normal(1));
    const a = await connect(0);
    const b = await connect(2);
    await a.waitForStatus('live');
    await b.waitForStatus('live');
    expect(a.balls.map((x) => x.seq)).toEqual([1, 2, 3, 4]);
    expect(b.balls.map((x) => x.seq)).toEqual([3, 4]);

    await deliver(normal(6));
    await a.waitForBalls(5);
    await b.waitForBalls(3);
    expect(a.balls.at(-1)!.seq).toBe(5);
    expect(b.balls.at(-1)!.seq).toBe(5);
  });
});

describe('WebSocket upgrade validation', () => {
  it('rejects missing matchId, invalid since, unknown match and bad origin', async () => {
    expect(await expectUpgradeRejected(server.port, '/ws')).toBe(400);
    expect(await expectUpgradeRejected(server.port, '/ws?since=1')).toBe(400);
    expect(await expectUpgradeRejected(server.port, '/ws?matchId=demo&since=-1')).toBe(400);
    expect(await expectUpgradeRejected(server.port, '/ws?matchId=demo&since=abc')).toBe(400);
    expect(await expectUpgradeRejected(server.port, '/ws?matchId=unknown&since=0')).toBe(404);
    expect(await expectUpgradeRejected(server.port, '/other?matchId=demo')).toBe(404);
  });

  it('accepts allowed browser origin and rejects disallowed origin', async () => {
    const ok = await connect(0, 'demo', 'http://localhost:3000');
    await ok.waitForStatus('live');
    expect(await expectUpgradeRejected(server.port, '/ws?matchId=demo&since=0')).toBe(101);
    // Disallowed origin — raw client with an Origin header.
    const rejected = await new Promise<number>((resolve) => {
      import('ws').then(({ WebSocket }) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?matchId=demo&since=0`, {
          headers: { Origin: 'http://evil.example' },
        });
        ws.on('open', () => {
          ws.close();
          resolve(101);
        });
        ws.on('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
          ws.terminate();
        });
        ws.on('error', () => undefined);
      });
    });
    expect(rejected).toBe(403);
  });
});

describe('WebSocket gap recovery and duplicates', () => {
  it('recovers a missed event from PostgreSQL when a sequence gap is detected', async () => {
    for (let i = 0; i < 2; i += 1) await deliver(normal(1));
    const client = await connect(0);
    await client.waitForStatus('live');
    expect(client.balls.map((b) => b.seq)).toEqual([1, 2]);

    // Simulate a lost Redis message: persist ball 3 WITHOUT publishing it,
    // then publish ball 4 directly on the bus. The hub must notice the gap
    // and fetch ball 3 from the database before delivering ball 4.
    const savedListeners = server.ballFeed.hub.bus;
    // Temporarily detach the notifier-driven publish by publishing manually:
    // commit ball 3 with the notifier still active would publish it, so instead
    // insert directly via processDelivery while suppressing the bus publish.
    const originalPublish = server.bus.publish.bind(server.bus);
    let suppress = true;
    server.bus.publish = async (matchId, event) => {
      if (suppress) return;
      return originalPublish(matchId, event);
    };
    await deliver(normal(2)); // ball 3 — not published
    suppress = false;
    await deliver(normal(6)); // ball 4 — published, arrives after a gap
    await client.waitForBalls(4);
    server.bus.publish = originalPublish;
    void savedListeners;

    expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);
    expect(client.balls[2]!.ball).toMatchObject({ sequence: 3, totalRuns: 2 });
  });

  it('drops duplicate events (same seq delivered twice)', async () => {
    await deliver(normal(1));
    const client = await connect(0);
    await client.waitForStatus('live');
    await deliver(normal(2));
    await client.waitForBalls(2);

    // Re-publish ball 2 directly to Redis: the hub must ignore the duplicate.
    const ball2 = await prisma.ball.findFirstOrThrow({ where: { matchId: 'demo', sequence: 2 } });
    const { toBallEvent } =
      await import('../../apps/server/src/modules/simulator/delivery.service.js');
    await server.bus.publish('demo', {
      type: 'ball',
      seq: 2,
      ball: toBallEvent(ball2),
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(client.balls.map((b) => b.seq)).toEqual([1, 2]);
  });
});

describe('WebSocket abuse protection', () => {
  it('treats client messages as read-only and replies with an error event', async () => {
    const client = await connect(0);
    await client.waitForStatus('live');
    client.ws.send(JSON.stringify({ type: 'simulate', action: 'step' }));
    await waitUntil(() => client.events.some((e) => e.event.type === 'error'));
    const error = client.events.find((e) => e.event.type === 'error')!.event as {
      code: string;
    };
    expect(error.code).toBe('READ_ONLY');
    // No ball was created by the client message.
    expect(await prisma.ball.count()).toBe(0);
  });

  it('answers client ping with pong and ignores client_pong', async () => {
    const client = await connect(0);
    await client.waitForStatus('live');
    client.ws.send(JSON.stringify({ type: 'ping' }));
    client.ws.send(JSON.stringify({ type: 'client_pong' }));
    await waitUntil(() => client.events.some((e) => e.event.type === 'pong'));
  });
});

describe('reconnection and missed-ball replay', () => {
  it('a client that disconnects and reconnects with its last seq receives every missed ball', async () => {
    await deliver(normal(1));
    await deliver(normal(2));

    const first = await connect(0);
    await first.waitForStatus('live');
    await deliver(normal(3));
    await first.waitForBalls(3);
    const lastSeq = first.balls.at(-1)!.seq;
    expect(lastSeq).toBe(3);
    first.close();
    await new Promise((r) => setTimeout(r, 50));

    // Match continues while the fan is offline.
    await deliver(normal(4));
    await deliver(normal(5));
    await deliver(normal(6));
    await deliver(normal(1));
    await deliver(normal(0));

    const second = await connect(lastSeq);
    await second.waitForStatus('live');
    expect(second.balls.map((b) => b.seq)).toEqual([4, 5, 6, 7, 8]);

    await deliver(normal(6));
    await second.waitForBalls(6);
    expect(second.balls.map((b) => b.seq)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('delivers all balls even when a ball commits during the replay window', async () => {
    for (let i = 0; i < 20; i += 1) await deliver(normal(1));
    const client = await connect(5);
    // Commit concurrently with the replay.
    for (let i = 0; i < 10; i += 1) await deliver(normal(1));
    await client.waitForBalls(25);
    expect(client.balls.map((b) => b.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 6));
  });
});

describe('WebSocket robustness edge cases', () => {
  it('handles a client disconnecting abruptly during a ball broadcast', async () => {
    for (let i = 0; i < 3; i += 1) await deliver(normal(1));
    const clients = await Promise.all(Array.from({ length: 4 }, () => connect(3)));
    await Promise.all(clients.map((c) => c.waitForStatus('live')));

    // Abruptly terminate one client, then broadcast balls to the rest.
    clients[0]!.ws.terminate();
    await deliver(normal(2));
    await deliver(normal(1));

    await Promise.all(clients.slice(1).map((c) => c.waitForBalls(2)));
    for (const c of clients.slice(1)) {
      expect(c.balls.map((b) => b.seq)).toEqual([4, 5]);
    }
    // The hub cleans up the dead connection and keeps serving the others.
    await waitUntil(() => server.ballFeed.hub.stats().connectedClients <= 3, 2000);
    await deliver(normal(0));
    await clients[1]!.waitForBalls(3);
    expect(clients[1]!.balls.map((b) => b.seq)).toEqual([4, 5, 6]);
  });

  it('supports a client reconnecting while an earlier replay is still in progress', async () => {
    // Large enough history that replay spans several batches (REPLAY_BATCH_SIZE=100).
    const total = 250;
    for (let i = 0; i < total; i += 1) await deliver(normal(1));

    const first = await connect(0);
    // Wait until the replay has delivered a few balls, then drop the socket
    // mid-replay and reconnect with the cursor reached so far.
    await first.waitForBalls(5, 5000);
    const lastSeq = first.balls.at(-1)!.seq;
    const seenByFirst = first.balls.map((b) => b.seq);
    first.close();
    await new Promise((r) => setTimeout(r, 30));

    // Match keeps producing while the client is offline.
    for (let i = 0; i < 3; i += 1) await deliver(normal(2));
    const newest = total + 3;

    const second = await connect(lastSeq);
    await second.waitForStatus('live', 10_000);
    await second.waitForBalls(newest - lastSeq, 10_000);
    const seqs = second.balls.map((b) => b.seq);
    expect(seqs).toEqual(Array.from({ length: newest - lastSeq }, (_, i) => lastSeq + 1 + i));
    // The first connection's partial replay was strictly increasing too.
    for (let i = 1; i < seenByFirst.length; i += 1) {
      expect(seenByFirst[i]!).toBe(seenByFirst[i - 1]! + 1);
    }
  }, 30_000);

  it('isolates subscriptions by match id', async () => {
    const demo = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    await prisma.match.create({
      data: {
        id: 'other',
        title: 'Other Match',
        status: 'UPCOMING',
        homeTeamId: demo.homeTeamId,
        awayTeamId: demo.awayTeamId,
      },
    });

    const demoClient = await connect(0, 'demo');
    const otherClient = await connect(0, 'other');
    await Promise.all([demoClient.waitForStatus('live'), otherClient.waitForStatus('live')]);

    await processDelivery(prisma, { matchId: 'demo', delivery: normal(4) });
    await processDelivery(prisma, { matchId: 'other', delivery: normal(6) });
    await Promise.all([demoClient.waitForBalls(1), otherClient.waitForBalls(1)]);
    await new Promise((r) => setTimeout(r, 150));

    expect(demoClient.balls.map((b) => b.ball)).toMatchObject([
      { sequence: 1, totalRuns: 4, matchId: 'demo' },
    ]);
    expect(otherClient.balls.map((b) => b.ball)).toMatchObject([
      { sequence: 1, totalRuns: 6, matchId: 'other' },
    ]);
  });

  it('reports readiness with real dependency state', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/health/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      checks: Record<string, string>;
      realtime: { connectedClients: number; degraded: boolean };
    };
    expect(body.status).toBe('ok');
    expect(body.checks.database).toBe('ok');
    expect(body.checks.websocket).toBe('ok');
    expect(body.checks.redisPublisher).toBe('ok');
    expect(body.checks.redisSubscriber).toBe('ok');
    expect(body.realtime.degraded).toBe(false);

    // The exact health contract is unchanged.
    const health = await fetch(`http://127.0.0.1:${server.port}/api/health`);
    expect(await health.json()).toEqual({ status: 'ok' });
  });
});

describe('50-client load test', () => {
  it('delivers every persisted ball to all 50 connected clients within one second', async () => {
    for (let i = 0; i < 5; i += 1) await deliver(normal(1));

    const clients = await Promise.all(Array.from({ length: 50 }, () => connect(5)));
    await Promise.all(clients.map((c) => c.waitForStatus('live')));

    const ballsToSend = 6;
    const sentAt = new Map<number, number>();
    for (let i = 0; i < ballsToSend; i += 1) {
      const ball = await deliver(normal(1));
      sentAt.set(ball.sequence, Date.now());
    }

    // Every client must receive all 6 live balls.
    await Promise.all(clients.map((c) => c.waitForBalls(ballsToSend, 5000)));

    const latencies: number[] = [];
    let missing = 0;
    let duplicates = 0;
    let outOfOrder = 0;

    for (const client of clients) {
      const seqs = client.balls.map((b) => b.seq);
      expect(seqs).toHaveLength(ballsToSend);
      const expected = Array.from({ length: ballsToSend }, (_, i) => i + 6);
      if (seqs.join(',') !== expected.join(',')) missing += 1;
      if (new Set(seqs).size !== seqs.length) duplicates += 1;
      for (let i = 1; i < seqs.length; i += 1) if (seqs[i]! <= seqs[i - 1]!) outOfOrder += 1;
      for (const b of client.balls) {
        const t = sentAt.get(b.seq);
        if (t !== undefined) latencies.push(b.at - t);
      }
    }

    latencies.sort((a, b) => a - b);
    const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    const pct = (p: number) =>
      latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]!;
    const max = latencies[latencies.length - 1]!;

    console.log(
      `50-client load: samples=${latencies.length} avg=${avg.toFixed(1)}ms p50=${pct(0.5)}ms p95=${pct(0.95)}ms p99=${pct(0.99)}ms max=${max}ms`,
    );

    expect(missing).toBe(0);
    expect(duplicates).toBe(0);
    expect(outOfOrder).toBe(0);
    expect(max).toBeLessThan(1000);
    expect(latencies.length).toBe(50 * ballsToSend);
  }, 20_000);
});
