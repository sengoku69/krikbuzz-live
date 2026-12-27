import type { PredictionBucket } from './enums.js';

/** The exact wire values for the three prediction buckets. */
export const WIRE_PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type WirePredictionBucket = (typeof WIRE_PREDICTION_BUCKETS)[number];

/** Wire label → database enum. */
export const WIRE_TO_BUCKET: Record<WirePredictionBucket, PredictionBucket> = {
  '0-5': 'ZERO_TO_FIVE',
  '6-10': 'SIX_TO_TEN',
  '11+': 'ELEVEN_PLUS',
};

/** Database enum → wire label. */
export const BUCKET_TO_WIRE: Record<PredictionBucket, WirePredictionBucket> = {
  ZERO_TO_FIVE: '0-5',
  SIX_TO_TEN: '6-10',
  ELEVEN_PLUS: '11+',
};

/**
 * Normalises a submitted bucket value. Accepts the canonical hyphen forms
 * ("0-5", "6-10", "11+"), en-dash display forms ("0–5", "6–10") and stray
 * whitespace. Returns null for anything that is not one of the three buckets.
 */
export function normalizeWireBucketValue(value: string): WirePredictionBucket | null {
  const normalized = value.trim().replace(/[–—]/g, '-').replace(/\s+/g, '');
  if ((WIRE_PREDICTION_BUCKETS as readonly string[]).includes(normalized)) {
    return normalized as WirePredictionBucket;
  }
  return null;
}

/** Display label and inclusive run range for each over-prediction bucket. */
export interface PredictionBucketDefinition {
  bucket: PredictionBucket;
  /** Wire value used in API requests and responses. */
  value: WirePredictionBucket;
  label: string;
  minRuns: number;
  /** `null` means the bucket is open-ended (11+). */
  maxRuns: number | null;
  description: string;
}

export const PREDICTION_BUCKET_DEFINITIONS: readonly PredictionBucketDefinition[] = [
  {
    bucket: 'ZERO_TO_FIVE',
    value: '0-5',
    label: '0–5',
    minRuns: 0,
    maxRuns: 5,
    description: 'A quiet over: five runs or fewer.',
  },
  {
    bucket: 'SIX_TO_TEN',
    value: '6-10',
    label: '6–10',
    minRuns: 6,
    maxRuns: 10,
    description: 'A steady over: between six and ten runs.',
  },
  {
    bucket: 'ELEVEN_PLUS',
    value: '11+',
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

/**
 * Prediction accuracy: exact predictions / scored predictions × 100,
 * rounded to one decimal. Pending predictions are excluded; zero scored
 * predictions yields 0 (never NaN/Infinity).
 */
export function calculatePredictionAccuracy(
  exactPredictions: number,
  scoredPredictions: number,
): number {
  if (scoredPredictions <= 0) return 0;
  return Math.round((exactPredictions / scoredPredictions) * 1000) / 10;
}

/** Bucket label for display, e.g. ZERO_TO_FIVE → "0–5". */
export function bucketDisplayLabel(bucket: PredictionBucket): string {
  return PREDICTION_BUCKET_DEFINITIONS.find((d) => d.bucket === bucket)?.label ?? bucket;
}
