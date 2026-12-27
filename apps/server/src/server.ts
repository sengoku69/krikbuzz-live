import { createServer, type Server } from 'node:http';
import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { getLogger } from './config/logger.js';
import { disconnectPrisma, getPrisma } from './lib/prisma.js';
import { createSimulatorService } from './modules/simulator/simulator.service.js';
import { setSimulatorService } from './modules/simulator/simulator.registry.js';
import { BallFeedServer } from './websocket/websocket.server.js';
import { RedisBallEventBus } from './websocket/websocket.publisher.js';
import { createPrismaReplaySource } from './websocket/websocket.replay.js';
import { setBallFeedServer } from './websocket/realtime.registry.js';
import { onBallCommitted } from './websocket/ball-events.notifier.js';
import { reconcilePendingPredictions } from './modules/predictions/scoring.service.js';
import { ballEvent } from './websocket/websocket.protocol.js';
import { getAIProvider } from './modules/ai/ai.registry.js';
import { startCommentaryWorker } from './modules/ai-commentary/commentary.service.js';
import { setRealtimeEventSink } from './websocket/realtime-events.notifier.js';
import { closeRedisCommands } from './lib/redis-commands.js';

async function main(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();
  const app = createApp(env);
  const server: Server = createServer(app);
  const prisma = getPrisma();

  // ── Realtime: Redis Pub/Sub bus + native WebSocket ball feed ──────────────
  const bus = new RedisBallEventBus({ url: env.REDIS_URL || 'redis://localhost:6379' });
  await bus.start();
  if (!env.REDIS_URL) {
    logger.warn('REDIS_URL is not set — using default redis://localhost:6379');
  }

  const ballFeed = new BallFeedServer(server, {
    replay: createPrismaReplaySource(prisma),
    bus,
    allowedOrigins: env.CORS_ORIGINS,
    heartbeatIntervalMs: env.WS_HEARTBEAT_INTERVAL_MS,
    reconcileIntervalMs: env.REALTIME_RECONCILE_INTERVAL_MS,
  });
  setBallFeedServer(ballFeed);
  await ballFeed.start();

  // Publish committed balls to Redis after the transaction commits. Every
  // instance (including this one) receives the event via its Redis subscriber
  // and fans it out to its local WebSocket clients — never a duplicate path.
  const unsubscribe = onBallCommitted((ball) => {
    void bus.publish(ball.matchId, ballEvent(ball));
  });

  // Chat messages and AI commentary are published through the same Redis bus
  // after their database commits.
  setRealtimeEventSink((matchId, event) => {
    void bus.publish(matchId, event);
  });

  // Asynchronous AI commentary outbox worker (never blocks ball delivery).
  const commentaryWorker = startCommentaryWorker(prisma, {
    provider: getAIProvider(),
    intervalMs: env.COMMENTARY_WORKER_INTERVAL_MS,
    maxAttempts: env.COMMENTARY_MAX_ATTEMPTS,
  });

  // Reflect Redis availability changes on the hub so clients can observe
  // DEGRADED and recovery.
  const degradeTimer = setInterval(() => {
    ballFeed.hub.setDegraded(bus.isDegraded());
  }, 1000);
  degradeTimer.unref?.();

  // Idempotent prediction reconciliation: recovers any PENDING prediction on
  // an over that already completed (safety net — normal scoring happens in
  // the ball transaction).
  const reconcilePredictions = () => {
    void reconcilePendingPredictions(prisma)
      .then(({ scored, voided }) => {
        if (scored > 0 || voided > 0) {
          logger.info({ scored, voided }, 'Reconciled pending predictions');
        }
      })
      .catch((err) => {
        logger.warn({ err: (err as Error).message }, 'Prediction reconciliation failed');
      });
  };
  reconcilePredictions();
  const predictionReconcileTimer = setInterval(
    reconcilePredictions,
    env.PREDICTION_RECONCILE_INTERVAL_MS,
  );
  predictionReconcileTimer.unref?.();

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Krikbuzz API server listening');
  });

  // ── Simulator (single worker across instances via PostgreSQL advisory lock)
  let simulator: ReturnType<typeof createSimulatorService> | null = null;
  if (env.SIMULATOR_AUTOSTART) {
    simulator = createSimulatorService(prisma, env);
    setSimulatorService(simulator);
    simulator.start().catch((err) => {
      logger.error({ err: (err as Error).message }, 'Simulator failed to start');
    });
  } else {
    logger.info('Simulator autostart disabled (SIMULATOR_AUTOSTART=false)');
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    clearInterval(degradeTimer);
    clearInterval(predictionReconcileTimer);
    unsubscribe();
    commentaryWorker.stop();
    setRealtimeEventSink(null);
    const finish = () => {
      void disconnectPrisma().finally(() => process.exit(0));
    };
    const closeInfra = async () => {
      await ballFeed
        .close()
        .catch((err) => logger.warn({ err: (err as Error).message }, 'WebSocket close failed'));
      setBallFeedServer(null);
      await bus
        .close()
        .catch((err) => logger.warn({ err: (err as Error).message }, 'Redis close failed'));
      await closeRedisCommands().catch(() => undefined);
    };
    const stopSimulator = async () => {
      if (simulator) {
        await simulator
          .stop()
          .catch((err) => logger.warn({ err: (err as Error).message }, 'Simulator stop failed'));
        setSimulatorService(null);
      }
    };
    void Promise.all([closeInfra(), stopSimulator()]).finally(() => {
      server.close(finish);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
