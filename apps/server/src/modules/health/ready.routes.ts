import { Router } from 'express';
import type { ReadinessResponse } from '@krikbuzz/shared';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { getPrisma } from '../../lib/prisma.js';
import { getRealtimeHub } from '../../websocket/realtime.registry.js';
import { getSimulatorService } from '../simulator/simulator.registry.js';
import { getSimulatorRuntime } from '../simulator/simulator.state.js';
import { isSimulatorHeartbeatFresh, readSimulatorControl } from '../simulator/simulator.control.js';
import { getOperationalState } from '../../lib/operational-state.js';

export const readyRouter = Router();

/**
 * GET /api/health/ready — readiness diagnostics.
 * Reports dependency state without exposing credentials or infrastructure details.
 */
readyRouter.get('/', async (_req, res) => {
  let database: 'ok' | 'unavailable' = 'ok';
  try {
    await getPrisma().$queryRaw`SELECT 1`;
  } catch {
    database = 'unavailable';
  }

  const hub = getRealtimeHub();
  const bus = hub?.bus ?? null;
  const stats = hub?.stats() ?? { connectedClients: 0, subscribedClients: 0, degraded: false };

  const redisPublisher = !bus ? 'disabled' : bus.isPublisherReady() ? 'ok' : 'degraded';
  const redisSubscriber = !bus ? 'disabled' : bus.isSubscriberReady() ? 'ok' : 'degraded';
  const websocket = hub ? 'ok' : 'unavailable';

  const simulator = getSimulatorService();
  const runtime = getSimulatorRuntime();
  let simulatorStatus: 'ok' | 'paused' | 'unavailable';
  if (simulator) {
    simulatorStatus = runtime.paused ? 'paused' : runtime.running ? 'ok' : 'unavailable';
  } else {
    // API-only instance: the simulator runs in the dedicated worker process.
    const control = await readSimulatorControl(getPrisma()).catch(() => null);
    simulatorStatus = isSimulatorHeartbeatFresh(control)
      ? control!.paused
        ? 'paused'
        : 'ok'
      : 'unavailable';
  }

  const workers = getOperationalState().workers;
  const checks = {
    database,
    redisPublisher,
    redisSubscriber,
    websocket,
    simulator: simulatorStatus,
    commentaryWorker: workers.commentary,
    summaryWorker: workers.summary,
    notificationWorker: workers.notifications,
  } as const;

  // The simulator worker is intentionally single-leader across instances, so
  // an instance without a worker is not degraded — its state is reported in
  // `checks.simulator` for diagnostics only.
  const degraded =
    database !== 'ok' || redisPublisher === 'degraded' || redisSubscriber === 'degraded';

  const body: ReadinessResponse = {
    status: database !== 'ok' ? 'down' : degraded ? 'degraded' : 'ok',
    checks,
    realtime: {
      connectedClients: stats.connectedClients,
      subscribedClients: stats.subscribedClients,
      degraded: stats.degraded || redisPublisher === 'degraded' || redisSubscriber === 'degraded',
    },
  };

  res.status(database === 'ok' ? 200 : 503).json(body);
  void DEMO_MATCH_ID;
});
