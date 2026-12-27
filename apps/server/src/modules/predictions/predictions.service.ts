import {
  WIRE_TO_BUCKET,
  normalizeWireBucketValue,
  type CreatePredictionInput,
  type PredictionStateResponse,
  type PredictionTarget,
  type PredictionView,
  type PredictionWindowState,
} from '@krikbuzz/shared';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';
import { incCounter } from '../../lib/metrics.js';
import { AppError } from '../../utils/errors.js';
import { MAX_LEGAL_BALLS_PER_INNINGS, WICKETS_ALL_OUT } from '@krikbuzz/shared';
import { toPredictionView, statsFromGroups } from './predictions.mapper.js';

export interface PredictionMatchRow {
  id: string;
  status: 'UPCOMING' | 'LIVE' | 'COMPLETED';
  cycleNumber: number;
  currentInnings: number;
  currentScore: number;
  wickets: number;
  legalBalls: number;
}

export interface PredictionContext {
  match: PredictionMatchRow;
  activeInnings: {
    id: string;
    inningsNumber: number;
    cycleNumber: number;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    status: string;
  } | null;
  target: PredictionTarget | null;
  window: PredictionWindowState;
}

/**
 * Determines the current prediction window from persisted state.
 *
 * The next unstarted over is derived from actual deliveries (max overNumber in
 * the active innings + 1), NOT from `legalBalls / 6`: a wide or no-ball at the
 * start of an over starts that over without advancing the legal-ball count.
 */
export async function getPredictionContext(
  matchId: string,
  db: PrismaClient = getPrisma(),
): Promise<PredictionContext> {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      status: true,
      cycleNumber: true,
      currentInnings: true,
      currentScore: true,
      wickets: true,
      legalBalls: true,
    },
  });
  if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);

  if (match.status === 'UPCOMING' || match.currentInnings === 0) {
    return {
      match,
      activeInnings: null,
      target: null,
      window: {
        open: false,
        status: 'NOT_STARTED',
        reason: 'The match has not started yet. Predictions open with the first ball.',
      },
    };
  }

  const innings = await db.innings.findFirst({
    where: {
      matchId,
      cycleNumber: match.cycleNumber,
      inningsNumber: match.currentInnings,
      status: 'IN_PROGRESS',
    },
    select: {
      id: true,
      inningsNumber: true,
      cycleNumber: true,
      totalRuns: true,
      wickets: true,
      legalBalls: true,
      status: true,
    },
  });

  if (!innings) {
    const status = match.status === 'COMPLETED' ? 'INNINGS_COMPLETE' : 'NO_ACTIVE_INNINGS';
    return {
      match,
      activeInnings: null,
      target: null,
      window: {
        open: false,
        status,
        reason:
          status === 'INNINGS_COMPLETE'
            ? 'The innings has finished. New predictions open with the next innings or cycle.'
            : 'No active innings are available for predictions.',
      },
    };
  }

  if (innings.wickets >= WICKETS_ALL_OUT || innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS) {
    return {
      match,
      activeInnings: innings,
      target: null,
      window: {
        open: false,
        status: 'INNINGS_COMPLETE',
        reason: 'The innings has finished. New predictions open with the next innings or cycle.',
      },
    };
  }

  const latest = await db.ball.findFirst({
    where: { inningsId: innings.id },
    orderBy: { overNumber: 'desc' },
    select: { overNumber: true },
  });
  const currentOver = latest?.overNumber ?? 0;
  const nextOver = currentOver + 1;
  const target: PredictionTarget = {
    inningsId: innings.id,
    inningsNumber: innings.inningsNumber,
    cycleNumber: innings.cycleNumber,
    currentOver,
    nextOver,
    score: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
  };

  return {
    match,
    activeInnings: innings,
    target,
    window: { open: true, status: 'OPEN', reason: null },
  };
}

/**
 * Submits a prediction for the next unstarted over of the active innings.
 *
 * Concurrency: the transaction takes the same `SELECT ... FOR UPDATE` row lock
 * on the Match row that `processDelivery` takes for the first ball of an over.
 * The two operations are therefore strictly serialised: if the first ball of
 * the target over commits first, the over has started and the prediction is
 * rejected with PREDICTION_LOCKED (409).
 */
export async function submitPrediction(
  userId: string,
  matchId: string,
  input: CreatePredictionInput,
): Promise<PredictionView> {
  const bucketValue = normalizeWireBucketValue(input.bucket);
  if (!bucketValue) {
    throw new AppError(422, 'INVALID_PREDICTION', 'bucket must be one of "0-5", "6-10" or "11+".');
  }
  if (!Number.isInteger(input.innings) || input.innings < 1) {
    throw new AppError(422, 'INVALID_PREDICTION', 'innings must be a positive integer.');
  }
  if (!Number.isInteger(input.over) || input.over < 1) {
    throw new AppError(422, 'INVALID_PREDICTION', 'over must be a positive integer.');
  }
  const bucket = WIRE_TO_BUCKET[bucketValue];
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    // Same lock as ball processing: serialises submission vs. the first
    // delivery of the target over.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);
    }

    const match = await tx.match.findUniqueOrThrow({
      where: { id: matchId },
      select: { id: true, status: true, cycleNumber: true, currentInnings: true },
    });
    if (match.status === 'UPCOMING' || match.currentInnings === 0) {
      throw new AppError(409, 'PREDICTION_WINDOW_CLOSED', 'The match has not started yet.');
    }
    if (match.status !== 'LIVE') {
      throw new AppError(
        409,
        'PREDICTION_WINDOW_CLOSED',
        'The match is not accepting predictions.',
      );
    }

    const innings = await tx.innings.findFirst({
      where: {
        matchId,
        cycleNumber: match.cycleNumber,
        inningsNumber: match.currentInnings,
      },
      select: {
        id: true,
        inningsNumber: true,
        cycleNumber: true,
        status: true,
        wickets: true,
        legalBalls: true,
      },
    });
    if (!innings || innings.status !== 'IN_PROGRESS') {
      throw new AppError(409, 'INNINGS_NOT_ACTIVE', 'The current innings is not active.');
    }
    if (input.innings !== innings.inningsNumber) {
      throw new AppError(
        409,
        'INNINGS_NOT_ACTIVE',
        `Only the current innings (innings ${innings.inningsNumber}) is open for predictions.`,
      );
    }
    if (innings.wickets >= WICKETS_ALL_OUT || innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS) {
      throw new AppError(409, 'PREDICTION_WINDOW_CLOSED', 'The current innings has finished.');
    }

    const latest = await tx.ball.findFirst({
      where: { inningsId: innings.id },
      orderBy: { overNumber: 'desc' },
      select: { overNumber: true },
    });
    const currentOver = latest?.overNumber ?? 0;
    const nextOver = currentOver + 1;

    if (input.over < nextOver) {
      throw new AppError(
        409,
        'PREDICTION_LOCKED',
        `Over ${input.over} has already started. Predictions lock when the over begins.`,
      );
    }
    if (input.over > nextOver) {
      throw new AppError(
        422,
        'INVALID_PREDICTION',
        `You can only predict the next unstarted over (over ${nextOver}).`,
      );
    }

    try {
      const created = await tx.prediction.create({
        data: {
          matchId,
          inningsId: innings.id,
          userId,
          inningsNumber: innings.inningsNumber,
          overNumber: input.over,
          bucket,
          status: 'PENDING',
        },
      });
      incCounter('krikbuzz_prediction_submissions_total', 'Predictions accepted and persisted');
      return toPredictionView(created, innings.cycleNumber);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError(
          409,
          'PREDICTION_ALREADY_EXISTS',
          `You have already predicted over ${input.over} of this innings.`,
        );
      }
      throw err;
    }
  });
}

/** Returns the prediction window, target and the user's history/statistics. */
export async function getPredictionState(
  userId: string,
  matchId: string,
): Promise<PredictionStateResponse> {
  const prisma = getPrisma();
  const context = await getPredictionContext(matchId, prisma);

  const [rows, groups] = await Promise.all([
    prisma.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ submittedAt: 'desc' }],
      take: 200,
      include: { innings: { select: { cycleNumber: true } } },
    }),
    prisma.prediction.groupBy({
      by: ['status', 'points'],
      where: { matchId, userId },
      _count: { _all: true },
    }),
  ]);

  const predictions = rows.map((row) => toPredictionView(row, row.innings?.cycleNumber ?? null));

  return {
    matchId,
    matchStatus: context.match.status,
    window: context.window,
    target: context.target,
    predictions,
    stats: statsFromGroups(groups),
  };
}
