import { createServer, type Server } from 'node:http';
import { getEnv } from './config/env.js';
import { getLogger } from './config/logger.js';
import { disconnectPrisma, getPrisma } from './lib/prisma.js';
import { closeRedisCommands } from './lib/redis-commands.js';
import { configureAI } from './modules/ai/ai.registry.js';
import { configurePush } from './modules/notifications/notifications.config.js';
import { createSimulatorService } from './modules/simulator/simulator.service.js';
import { startBackgroundWorkers, type BackgroundWorkers } from './workers.js';
import { RedisBallEventBus } from './websocket/websocket.publisher.js';
import { onBallCommitted } from './websocket/ball-events.notifier.js';
import { setRealtimeEventSink } from './websocket/realtime-events.notifier.js';
import { ballEvent } from './websocket/websocket.protocol.js';

/**
 * Standalone background-worker process (`npm run start:worker`).
 *
 * Responsibilities (each safe to run alongside API instances):
 *   - AI commentary outbox worker (claims jobs atomically)
 *   - AI innings-summary outbox worker
 *   - Push-notification outbox worker
 *   - Prediction reconciliation safety net
 *   - Optional simulator worker when SIMULATOR_AUTOSTART=true (single leader
 *     across all processes via the PostgreSQL advisory lock)
 *
 * API instances deployed with `WORKERS_ENABLED=false` then only serve HTTP +
 * WebSocket traffic. The worker exposes a tiny health endpoint on
 * WORKER_HEALTH_PORT for orchestrator liveness/readiness probes.
 */
async function main(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();
  configureAI(env);
  configurePush(env);

  // Publish committed balls and worker-generated commentary/summary events to
  // Redis so API instances can fan them out to connected WebSocket clients.
  // The worker is publisher-only: it never subscribes to the bus itself.
  const bus = new RedisBallEventBus({
    url: env.REDIS_URL || 'redis://localhost:6379',
    publisherOnly: true,
  });
  await bus.start();
  if (!env.REDIS_URL) {
    logger.warn('REDIS_URL is not set — using default redis://localhost:6379');
  }
  const unsubscribe = onBallCommitted((ball) => {
    void bus.publish(ball.matchId, ballEvent(ball));
  });
  setRealtimeEventSink((matchId, event) => {
    void bus.publish(matchId, event);
  });

  const prisma = getPrisma();
  const workers: BackgroundWorkers = startBackgroundWorkers(prisma, env);

  let simulator: ReturnType<typeof createSimulatorService> | null = null;
  if (env.SIMULATOR_AUTOSTART) {
    simulator = createSimulatorService(prisma, env);
    simulator.start().catch((err) => {
      logger.error({ err: (err as Error).message }, 'Simulator failed to start in worker process');
    });
  } else {
    logger.info('Simulator autostart disabled in worker process (SIMULATOR_AUTOSTART=false)');
  }

  const healthServer: Server = createServer((req, res) => {
    if (req.url === '/health' || req.url === '/ready') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          role: 'worker',
          workers: workers.status(),
          simulator: env.SIMULATOR_AUTOSTART ? 'enabled' : 'disabled',
        }),
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  });
  healthServer.listen(env.WORKER_HEALTH_PORT, () => {
    logger.info({ port: env.WORKER_HEALTH_PORT }, 'Krikbuzz worker process listening');
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Worker shutting down');
    workers.stop();
    unsubscribe();
    setRealtimeEventSink(null);
    const stopSimulator = simulator
      ? simulator
          .stop()
          .catch((err) => logger.warn({ err: (err as Error).message }, 'Simulator stop failed'))
      : Promise.resolve();
    void Promise.all([
      stopSimulator,
      bus
        .close()
        .catch((err) => logger.warn({ err: (err as Error).message }, 'Redis close failed')),
      closeRedisCommands().catch(() => undefined),
    ])
      .then(() => disconnectPrisma().catch(() => undefined))
      .finally(() => {
        healthServer.close(() => process.exit(0));
      });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start worker:', err);
  process.exit(1);
});
