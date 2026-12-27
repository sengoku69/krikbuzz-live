import type { Env } from './config/env.js';
import { createModuleLogger } from './config/logger.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { getAIProvider } from './modules/ai/ai.registry.js';
import { startCommentaryWorker } from './modules/ai-commentary/commentary.service.js';
import { startSummaryWorker } from './modules/ai-summary/summary.service.js';
import { startNotificationWorker } from './modules/notifications/notifications.service.js';
import { reconcilePendingPredictions } from './modules/predictions/scoring.service.js';

const log = createModuleLogger('workers');

export interface BackgroundWorkers {
  /** Human-readable status for readiness diagnostics. */
  status(): {
    commentary: 'ok' | 'disabled';
    summary: 'ok' | 'disabled';
    notifications: 'ok' | 'disabled';
    predictions: 'ok' | 'disabled';
  };
  stop(): void;
}

/**
 * Starts the durable outbox workers and periodic reconciliation jobs:
 *
 * - AI commentary outbox (one job per ball, created in the ball transaction)
 * - AI innings-summary outbox (one job per completed innings)
 * - Push-notification outbox (match events + personal prediction results)
 * - Prediction reconciliation safety net
 *
 * All workers are safe to run in every API instance: jobs are claimed with
 * conditional `UPDATE ... WHERE status = 'PENDING'` statements, so each job is
 * processed exactly once across processes (at-least-once on crash recovery).
 * The simulator, by contrast, is single-leader via a PostgreSQL advisory lock.
 */
export function startBackgroundWorkers(prisma: PrismaClient, env: Env): BackgroundWorkers {
  const provider = getAIProvider();
  const commentary = startCommentaryWorker(prisma, {
    provider,
    intervalMs: env.COMMENTARY_WORKER_INTERVAL_MS,
    maxAttempts: env.COMMENTARY_MAX_ATTEMPTS,
  });
  const summary = startSummaryWorker(prisma, {
    provider,
    intervalMs: env.SUMMARY_WORKER_INTERVAL_MS,
    maxAttempts: env.SUMMARY_MAX_ATTEMPTS,
  });
  const notifications = startNotificationWorker(prisma, {
    intervalMs: env.PUSH_WORKER_INTERVAL_MS,
  });

  // Idempotent prediction reconciliation: recovers any PENDING prediction on
  // an over that already completed (safety net — normal scoring happens in
  // the ball transaction).
  const reconcilePredictions = () => {
    void reconcilePendingPredictions(prisma)
      .then(({ scored, voided }) => {
        if (scored > 0 || voided > 0) {
          log.info({ scored, voided }, 'Reconciled pending predictions');
        }
      })
      .catch((err) => {
        log.warn({ err: (err as Error).message }, 'Prediction reconciliation failed');
      });
  };
  reconcilePredictions();
  const predictionReconcileTimer = setInterval(
    reconcilePredictions,
    env.PREDICTION_RECONCILE_INTERVAL_MS,
  );
  predictionReconcileTimer.unref?.();

  log.info(
    {
      aiProvider: provider?.name ?? null,
      commentary: Boolean(provider),
      summary: Boolean(provider),
      notifications: true,
    },
    'Background workers started',
  );

  return {
    status: () => ({
      commentary: provider ? 'ok' : 'disabled',
      summary: provider ? 'ok' : 'disabled',
      notifications: 'ok',
      predictions: 'ok',
    }),
    stop: () => {
      clearInterval(predictionReconcileTimer);
      commentary.stop();
      summary.stop();
      notifications.stop();
    },
  };
}
