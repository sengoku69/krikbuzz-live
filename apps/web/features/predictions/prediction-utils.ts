import {
  PREDICTION_BUCKET_DEFINITIONS,
  PREDICTION_POINTS_ADJACENT,
  PREDICTION_POINTS_EXACT,
  type PredictionView,
  type WirePredictionBucket,
} from '@krikbuzz/shared';

export type PredictionOutcome = 'exact' | 'adjacent' | 'incorrect' | 'pending' | 'void';

/** Classification of a stored prediction for display. */
export function predictionOutcome(prediction: PredictionView): PredictionOutcome {
  if (prediction.status === 'PENDING') return 'pending';
  if (prediction.status === 'VOID') return 'void';
  if (prediction.points === PREDICTION_POINTS_EXACT) return 'exact';
  if (prediction.points === PREDICTION_POINTS_ADJACENT) return 'adjacent';
  return 'incorrect';
}

/** Display label for a wire bucket value, e.g. "6-10" → "6–10". */
export function bucketLabel(value: WirePredictionBucket | null | undefined): string {
  if (!value) return '—';
  return PREDICTION_BUCKET_DEFINITIONS.find((d) => d.value === value)?.label ?? value;
}

/** The most recently scored prediction (latest scoredAt), if any. */
export function latestScoredPrediction(predictions: PredictionView[]): PredictionView | null {
  let latest: PredictionView | null = null;
  for (const p of predictions) {
    if (p.status !== 'SCORED' || !p.scoredAt) continue;
    if (!latest || (latest.scoredAt ?? '') < p.scoredAt) latest = p;
  }
  return latest;
}
