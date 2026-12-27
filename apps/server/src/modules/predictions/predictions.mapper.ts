import {
  BUCKET_TO_WIRE,
  calculatePredictionAccuracy,
  type PredictionStats,
  type PredictionView,
} from '@krikbuzz/shared';
import type { Prediction } from '../../generated/prisma/client.js';

/** Maps a persisted Prediction row to the public API DTO. */
export function toPredictionView(
  prediction: Prediction,
  cycleNumber: number | null,
): PredictionView {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    userId: prediction.userId,
    inningsId: prediction.inningsId,
    cycleNumber,
    innings: prediction.inningsNumber,
    over: prediction.overNumber,
    inningsNumber: prediction.inningsNumber,
    overNumber: prediction.overNumber,
    bucket: BUCKET_TO_WIRE[prediction.bucket],
    status: prediction.status,
    points: prediction.points,
    actualRuns: prediction.actualRuns,
    actualBucket: prediction.actualBucket ? BUCKET_TO_WIRE[prediction.actualBucket] : null,
    submittedAt: prediction.submittedAt.toISOString(),
    scoredAt: prediction.scoredAt?.toISOString() ?? null,
  };
}

export interface PredictionStatusGroup {
  status: string;
  points: number;
  _count: { _all: number };
}

/** Aggregates prediction statistics from grouped (status, points) counts. */
export function statsFromGroups(groups: PredictionStatusGroup[]): PredictionStats {
  let total = 0;
  let scored = 0;
  let pending = 0;
  let exact = 0;
  let adjacent = 0;
  let totalPoints = 0;

  for (const group of groups) {
    const count = group._count._all;
    total += count;
    if (group.status === 'SCORED') {
      scored += count;
      totalPoints += group.points * count;
      if (group.points === 10) exact += count;
      else if (group.points === 3) adjacent += count;
    } else if (group.status === 'PENDING') {
      pending += count;
    }
  }

  return {
    totalPredictions: total,
    scoredPredictions: scored,
    pendingPredictions: pending,
    exactPredictions: exact,
    adjacentPredictions: adjacent,
    incorrectPredictions: Math.max(0, scored - exact - adjacent),
    totalPoints,
    accuracy: calculatePredictionAccuracy(exact, scored),
  };
}
