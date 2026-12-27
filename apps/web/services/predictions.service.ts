import {
  API_ROUTES,
  type LeaderboardResponse,
  type PredictionStateResponse,
  type PredictionView,
  type SubmitPredictionResponse,
  type WirePredictionBucket,
} from '@krikbuzz/shared';
import { apiRequest } from './api-client';

/** Authenticated fan prediction state: window, target over, history and stats. */
export async function fetchPredictionState(
  matchId: string,
  signal?: AbortSignal,
): Promise<PredictionStateResponse> {
  return apiRequest<PredictionStateResponse>(API_ROUTES.predictions(matchId), { signal });
}

export interface SubmitPredictionRequest {
  innings: number;
  over: number;
  bucket: WirePredictionBucket;
}

/** Submits a prediction for the next unstarted over of the active innings. */
export async function submitPredictionRequest(
  matchId: string,
  input: SubmitPredictionRequest,
): Promise<PredictionView> {
  const res = await apiRequest<SubmitPredictionResponse>(API_ROUTES.predictions(matchId), {
    method: 'POST',
    body: input,
  });
  return res.prediction;
}

/** Public, database-derived match leaderboard (all innings/cycles aggregated). */
export async function fetchLeaderboard(
  matchId: string,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  return apiRequest<LeaderboardResponse>(API_ROUTES.leaderboard(matchId), { signal });
}
