import { bucketDisplayLabel, bucketForRuns, scorePrediction } from '@krikbuzz/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { createModuleLogger } from '../../config/logger.js';
import { incCounter } from '../../lib/metrics.js';
import { enqueueNotification } from '../notifications/notifications.service.js';
import { getPushConfig } from '../notifications/notifications.config.js';

const log = createModuleLogger('prediction-scoring');

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Actual runs scored in an over: the sum of `totalRuns` of every persisted
 * delivery in that innings/over — including batter runs, wide/no-ball
 * penalties, byes and leg-byes.
 */
export async function getOverRuns(
  db: DbClient,
  inningsId: string,
  overNumber: number,
): Promise<number> {
  const agg = await db.ball.aggregate({
    where: { inningsId, overNumber },
    _sum: { totalRuns: true },
  });
  return agg._sum.totalRuns ?? 0;
}

/**
 * Scores every PENDING prediction for an over using the persisted delivery
 * totals. Called inside the ball-processing transaction when the over
 * completes (6 legal balls) or the innings ends (partial final over).
 *
 * Idempotent: only rows still PENDING are updated, so calling it twice (or
 * concurrently) can never award points twice.
 */
export async function scoreOverPredictions(
  tx: Prisma.TransactionClient,
  inningsId: string,
  overNumber: number,
  now: Date,
): Promise<number> {
  const pending = await tx.prediction.findMany({
    where: { inningsId, overNumber, status: 'PENDING' },
    select: { id: true, bucket: true, userId: true, matchId: true },
  });
  if (pending.length === 0) return 0;

  const runs = await getOverRuns(tx, inningsId, overNumber);
  const actualBucket = bucketForRuns(runs);
  const notifyPredictionResults = getPushConfig().predictionResults;
  let scored = 0;

  for (const prediction of pending) {
    const points = scorePrediction(prediction.bucket, runs);
    const result = await tx.prediction.updateMany({
      where: { id: prediction.id, status: 'PENDING' },
      data: {
        points,
        actualRuns: runs,
        actualBucket,
        status: 'SCORED',
        scoredAt: now,
      },
    });
    scored += result.count;
    if (result.count === 1 && notifyPredictionResults) {
      // Personal push job for the fan whose prediction was just scored. Durable
      // outbox row inside the ball transaction; dispatched asynchronously.
      const verdict = points === 10 ? 'Exact!' : points === 3 ? 'Close!' : 'Missed';
      await enqueueNotification(tx, {
        eventType: 'PREDICTION_SCORED',
        matchId: prediction.matchId,
        userId: prediction.userId,
        dedupeKey: `prediction:${prediction.id}`,
        payload: {
          predictionId: prediction.id,
          message: `Over ${overNumber} went for ${runs} runs. You predicted ${bucketDisplayLabel(prediction.bucket)} — ${verdict} +${points} pts.`,
        },
      });
    }
  }

  if (scored > 0) {
    incCounter(
      'krikbuzz_prediction_scoring_total',
      'Predictions scored',
      { outcome: 'scored' },
      scored,
    );
  }

  if (scored > 0) {
    log.debug({ inningsId, overNumber, runs, actualBucket, scored }, 'Scored over predictions');
  }
  return scored;
}

/**
 * Voids PENDING predictions for overs that will never be bowled because the
 * innings ended in an earlier over (all out, target reached, or 20 overs).
 */
export async function voidPendingPredictionsAfter(
  tx: Prisma.TransactionClient,
  inningsId: string,
  lastOver: number,
  now: Date,
): Promise<number> {
  const result = await tx.prediction.updateMany({
    where: { inningsId, status: 'PENDING', overNumber: { gt: lastOver } },
    data: { status: 'VOID', points: 0, actualRuns: null, actualBucket: null, scoredAt: now },
  });
  return result.count;
}

/** True when an over can no longer receive deliveries. */
async function isOverComplete(
  db: DbClient,
  inningsId: string,
  overNumber: number,
): Promise<boolean> {
  const innings = await db.innings.findUnique({
    where: { id: inningsId },
    select: { status: true },
  });
  if (!innings) return false;
  if (innings.status === 'COMPLETED') return true;

  // A later over already has deliveries → this over has ended.
  const laterBall = await db.ball.findFirst({
    where: { inningsId, overNumber: { gt: overNumber } },
    select: { id: true },
  });
  if (laterBall) return true;

  const legalBalls = await db.ball.count({ where: { inningsId, overNumber, isLegal: true } });
  return legalBalls >= 6;
}

/**
 * Idempotent reconciliation for pending predictions attached to overs that are
 * already complete (e.g. a failure after the ball transaction committed).
 * Safe to run repeatedly and from multiple instances.
 */
export async function reconcilePendingPredictions(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<{ scored: number; voided: number }> {
  const pendingOvers = await prisma.prediction.findMany({
    where: { status: 'PENDING', inningsId: { not: null } },
    select: { inningsId: true, overNumber: true },
    distinct: ['inningsId', 'overNumber'],
  });

  let scored = 0;
  let voided = 0;

  for (const item of pendingOvers) {
    if (!item.inningsId) continue;
    const innings = await prisma.innings.findUnique({
      where: { id: item.inningsId },
      select: { status: true },
    });
    if (!innings) continue;

    if (innings.status === 'COMPLETED') {
      const lastBall = await prisma.ball.findFirst({
        where: { inningsId: item.inningsId },
        orderBy: { overNumber: 'desc' },
        select: { overNumber: true },
      });
      const finalOver = lastBall?.overNumber ?? 0;
      if (item.overNumber > finalOver) {
        voided += await prisma.$transaction(async (tx) => {
          const result = await tx.prediction.updateMany({
            where: {
              inningsId: item.inningsId!,
              overNumber: item.overNumber,
              status: 'PENDING',
            },
            data: {
              status: 'VOID',
              points: 0,
              actualRuns: null,
              actualBucket: null,
              scoredAt: now,
            },
          });
          return result.count;
        });
        continue;
      }
      scored += await prisma.$transaction((tx) =>
        scoreOverPredictions(tx, item.inningsId!, item.overNumber, now),
      );
      continue;
    }

    if (await isOverComplete(prisma, item.inningsId, item.overNumber)) {
      scored += await prisma.$transaction((tx) =>
        scoreOverPredictions(tx, item.inningsId!, item.overNumber, now),
      );
    }
  }

  return { scored, voided };
}
