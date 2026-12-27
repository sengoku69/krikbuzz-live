import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { BallFeedSocketEvent } from '@krikbuzz/shared';
import { createApp } from '../../apps/server/src/app.js';
import { configureTestEnv } from './helpers.js';
import { BallFeedServer } from '../../apps/server/src/websocket/websocket.server.js';
import { RedisBallEventBus } from '../../apps/server/src/websocket/websocket.publisher.js';
import { createPrismaReplaySource } from '../../apps/server/src/websocket/websocket.replay.js';
import {
  onBallCommitted,
  clearBallCommittedListeners,
} from '../../apps/server/src/websocket/ball-events.notifier.js';
import { ballEvent } from '../../apps/server/src/websocket/websocket.protocol.js';
import { setRealtimeEventSink } from '../../apps/server/src/websocket/realtime-events.notifier.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { setBallFeedServer } from '../../apps/server/src/websocket/realtime.registry.js';

export const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

export interface TestRealtimeServer {
  port: number;
  httpServer: Server;
  ballFeed: BallFeedServer;
  bus: RedisBallEventBus;
  close: () => Promise<void>;
}

/**
 * Starts an isolated API + WebSocket server on an ephemeral port backed by the
 * test database and the real Redis instance. Publish-after-commit is wired
 * exactly as in production (`onBallCommitted` → Redis → subscriber → hub).
 */
export async function startTestRealtimeServer(
  prisma: PrismaClient,
  options: { reconcileIntervalMs?: number; heartbeatIntervalMs?: number } = {},
): Promise<TestRealtimeServer> {
  const env = configureTestEnv();
  const app = createApp(env);
  const httpServer = createServer(app);
  const bus = new RedisBallEventBus({ url: REDIS_URL });
  await bus.start();
  // Wait for Redis connections to become ready (or fail fast).
  await waitUntil(() => bus.isPublisherReady() && bus.isSubscriberReady(), 5000);

  const ballFeed = new BallFeedServer(httpServer, {
    replay: createPrismaReplaySource(prisma),
    bus,
    allowedOrigins: env.CORS_ORIGINS,
    reconcileIntervalMs: options.reconcileIntervalMs ?? 200,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 60_000,
  });
  await ballFeed.start();

  const unsubscribe = onBallCommitted((ball) => {
    void bus.publish(ball.matchId, ballEvent(ball));
  });
  setRealtimeEventSink((matchId, event) => {
    void bus.publish(matchId, event);
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as AddressInfo).port;
  setBallFeedServer(ballFeed);

  return {
    port,
    httpServer,
    ballFeed,
    bus,
    close: async () => {
      unsubscribe();
      setRealtimeEventSink(null);
      clearBallCommittedListeners();
      await ballFeed.close();
      setBallFeedServer(null);
      await bus.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

export async function waitUntil(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('waitUntil timed out');
}

export interface TestClient {
  ws: WebSocket;
  events: Array<{ at: number; event: BallFeedSocketEvent }>;
  balls: Array<{ at: number; seq: number; ball: unknown }>;
  close: () => void;
  waitForBalls: (count: number, timeoutMs?: number) => Promise<void>;
  waitForStatus: (status: 'live' | 'syncing' | 'degraded', timeoutMs?: number) => Promise<void>;
}

/** Opens a native WebSocket client to the test server and records events. */
export function connectClient(
  port: number,
  matchId = 'demo',
  since = 0,
  options: { origin?: string } = {},
): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`, {
      headers: options.origin ? { Origin: options.origin } : undefined,
    });
    const events: TestClient['events'] = [];
    const balls: TestClient['balls'] = [];
    const client: TestClient = {
      ws,
      events,
      balls,
      close: () => ws.close(),
      waitForBalls: async (count, timeoutMs = 3000) => {
        await waitUntil(() => balls.length >= count, timeoutMs);
      },
      waitForStatus: async (status, timeoutMs = 3000) => {
        await waitUntil(
          () =>
            events.some(
              (e) =>
                e.event.type === 'subscribed' &&
                (e.event as { degraded?: boolean }).degraded === (status === 'degraded'),
            ),
          timeoutMs,
        );
      },
    };
    ws.on('open', () => resolve(client));
    ws.on('message', (raw) => {
      const at = Date.now();
      try {
        const event = JSON.parse(raw.toString()) as BallFeedSocketEvent;
        events.push({ at, event });
        if (event.type === 'ball') balls.push({ at, seq: event.seq, ball: event.ball });
      } catch {
        // ignore malformed
      }
    });
    ws.on('error', reject);
  });
}

/** Attempts a WebSocket upgrade and returns the HTTP status of the rejection. */
export function expectUpgradeRejected(port: number, path: string): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.on('error', () => {
      // Error follows unexpected-response; the status is resolved there.
    });
  });
}
