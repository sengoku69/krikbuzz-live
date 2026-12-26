import type { PredictionBucket } from './enums.js';

/** Display label and inclusive run range for each over-prediction bucket. */
export interface PredictionBucketDefinition {
  bucket: PredictionBucket;
  label: string;
  minRuns: number;
  /** `null` means the bucket is open-ended (11+). */
  maxRuns: number | null;
  description: string;
}

export const PREDICTION_BUCKET_DEFINITIONS: readonly PredictionBucketDefinition[] = [
  {
    bucket: 'ZERO_TO_FIVE',
    label: '0–5',
    minRuns: 0,
    maxRuns: 5,
    description: 'A quiet over: five runs or fewer.',
  },
  {
    bucket: 'SIX_TO_TEN',
    label: '6–10',
    minRuns: 6,
    maxRuns: 10,
    description: 'A steady over: between six and ten runs.',
  },
  {
    bucket: 'ELEVEN_PLUS',
    label: '11+',
    minRuns: 11,
    maxRuns: null,
    description: 'A big over: eleven runs or more.',
  },
] as const;

/** Points awarded for an exactly correct bucket. */
export const PREDICTION_POINTS_EXACT = 10;
/** Points awarded for an adjacent bucket. */
export const PREDICTION_POINTS_ADJACENT = 3;

/** Returns the bucket a number of runs in an over falls into. */
export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return 'ZERO_TO_FIVE';
  if (runs <= 10) return 'SIX_TO_TEN';
  return 'ELEVEN_PLUS';
}

/** Returns true when two buckets are adjacent in the 0–5 / 6–10 / 11+ scale. */
export function areBucketsAdjacent(a: PredictionBucket, b: PredictionBucket): boolean {
  const order: PredictionBucket[] = ['ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS'];
  return Math.abs(order.indexOf(a) - order.indexOf(b)) === 1;
}

/** Points earned by a prediction given the actual runs scored in the over. */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actual = bucketForRuns(actualRuns);
  if (predicted === actual) return PREDICTION_POINTS_EXACT;
  if (areBucketsAdjacent(predicted, actual)) return PREDICTION_POINTS_ADJACENT;
  return 0;
}
