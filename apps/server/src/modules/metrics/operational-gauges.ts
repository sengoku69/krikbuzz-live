import type { PrismaClient } from '../../generated/prisma/client.js';
import { setGauge } from '../../lib/metrics.js';
import { getRealtimeHub } from '../../websocket/realtime.registry.js';
import { getSimulatorService } from '../simulator/simulator.registry.js';
import { getSimulatorRuntime } from '../simulator/simulator.state.js';
import { isSimulatorHeartbeatFresh, readSimulatorControl } from '../simulator/simulator.control.js';
import { getAIProvider } from '../ai/ai.registry.js';
import { getPushConfig } from '../notifications/notifications.config.js';

/** Refreshes DB-backed gauges (outbox backlog, totals) right before a scrape. */
export async function refreshOperationalGauges(prisma: PrismaClient): Promise<void> {
  try {
    const [commentary, summaries, notifications, pendingPredictions] = await Promise.all([
      prisma.commentary.groupBy({
        by: ['generationStatus'],
        _count: { _all: true },
        where: { generationStatus: { in: ['PENDING', 'PROCESSING', 'FAILED'] } },
      }),
      prisma.inningsSummary.groupBy({
        by: ['generationStatus'],
        _count: { _all: true },
        where: { generationStatus: { in: ['PENDING', 'PROCESSING', 'FAILED'] } },
      }),
      prisma.notificationJob.groupBy({
        by: ['status'],
        _count: { _all: true },
        where: { status: { in: ['PENDING', 'PROCESSING', 'FAILED'] } },
      }),
      prisma.prediction.count({ where: { status: 'PENDING' } }),
    ]);
    const map = (
      rows: Array<{ _count: { _all: number } } & Record<string, unknown>>,
      key: string,
    ) => Object.fromEntries(rows.map((r) => [String(r[key]), r._count._all]));

    const c = map(commentary as never, 'generationStatus');
    setGauge(
      'krikbuzz_commentary_jobs_pending',
      'Commentary outbox jobs not yet completed',
      Number(c.PENDING ?? 0) + Number(c.PROCESSING ?? 0),
    );
    setGauge(
      'krikbuzz_commentary_jobs_failed',
      'Commentary outbox jobs in terminal FAILED state',
      Number(c.FAILED ?? 0),
    );
    const s = map(summaries as never, 'generationStatus');
    setGauge(
      'krikbuzz_innings_summary_jobs_pending',
      'Innings summary jobs not yet completed',
      Number(s.PENDING ?? 0) + Number(s.PROCESSING ?? 0),
    );
    setGauge(
      'krikbuzz_innings_summary_jobs_failed',
      'Innings summary jobs in terminal FAILED state',
      Number(s.FAILED ?? 0),
    );
    const n = map(notifications as never, 'status');
    setGauge(
      'krikbuzz_notification_jobs_pending',
      'Notification jobs not yet dispatched',
      Number(n.PENDING ?? 0) + Number(n.PROCESSING ?? 0),
    );
    setGauge(
      'krikbuzz_notification_jobs_failed',
      'Notification jobs in terminal FAILED state',
      Number(n.FAILED ?? 0),
    );
    setGauge('krikbuzz_predictions_pending', 'Pending (unscored) predictions', pendingPredictions);
  } catch {
    // Gauges are best-effort; a DB blip must not fail the scrape.
  }

  const hub = getRealtimeHub();
  const stats = hub?.stats();
  const bus = hub?.bus ?? null;
  setGauge(
    'krikbuzz_ws_connections_active',
    'Currently connected WebSocket clients',
    stats?.connectedClients ?? 0,
  );
  setGauge(
    'krikbuzz_ws_connections_subscribed',
    'WebSocket clients in live state',
    stats?.subscribedClients ?? 0,
  );
  setGauge(
    'krikbuzz_redis_publisher_up',
    'Redis publisher connection ready (1/0)',
    bus ? (bus.isPublisherReady() ? 1 : 0) : 0,
  );
  setGauge(
    'krikbuzz_redis_subscriber_up',
    'Redis subscriber connection ready (1/0)',
    bus ? (bus.isSubscriberReady() ? 1 : 0) : 0,
  );

  const simulator = getSimulatorService();
  const runtime = getSimulatorRuntime();
  let simulatorRunning = Boolean(simulator && runtime.running);
  let simulatorPaused = runtime.paused;
  if (!simulator) {
    // API-only instance: reflect the dedicated worker via its heartbeat.
    const control = await readSimulatorControl(prisma).catch(() => null);
    simulatorRunning = isSimulatorHeartbeatFresh(control);
    simulatorPaused = control?.paused ?? false;
  }
  setGauge(
    'krikbuzz_simulator_running',
    'Simulator worker running (1/0)',
    simulatorRunning ? 1 : 0,
  );
  setGauge('krikbuzz_simulator_paused', 'Simulator paused by admin (1/0)', simulatorPaused ? 1 : 0);
  setGauge('krikbuzz_ai_configured', 'AI provider configured (1/0)', getAIProvider() ? 1 : 0);
  setGauge(
    'krikbuzz_push_configured',
    'Web Push VAPID configured (1/0)',
    getPushConfig().enabled ? 1 : 0,
  );
}
