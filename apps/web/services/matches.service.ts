import {
  API_ROUTES,
  type BallEvent,
  type BallsResponse,
  type MatchSummary,
  type SimulateAction,
  type SimulateResponse,
} from '@krikbuzz/shared';
import { apiRequest } from './api-client';

export async function fetchMatches(signal?: AbortSignal): Promise<MatchSummary[]> {
  const data = await apiRequest<{ matches: MatchSummary[] }>(API_ROUTES.matches, { signal });
  return data.matches;
}

export async function fetchMatch(id: string, signal?: AbortSignal): Promise<MatchSummary> {
  const data = await apiRequest<{ match: MatchSummary }>(API_ROUTES.match(id), { signal });
  return data.match;
}

/**
 * Fetches committed balls with sequence greater than `since` (ascending).
 * Temporary HTTP polling transport for Phase 2 — replaced by native
 * WebSockets in Phase 3. Never fetches the full history on a poll.
 */
export async function fetchBalls(
  id: string,
  since: number,
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<BallsResponse> {
  const limit = options.limit ?? 100;
  const path = `${API_ROUTES.matchBalls(id, since)}&limit=${limit}`;
  return apiRequest<BallsResponse>(path, { signal: options.signal });
}

/** Admin-only simulator control (step / pause / resume / status). */
export async function simulateMatch(id: string, action: SimulateAction): Promise<SimulateResponse> {
  return apiRequest<SimulateResponse>(API_ROUTES.simulate(id), {
    method: 'POST',
    body: { action },
  });
}

/**
 * Loads a bounded window of balls immediately before `beforeSequence`.
 * Uses the `since` endpoint with a small `limit` computed to cover the window
 * (the demo timeline shows at most a few dozen balls at a time).
 */
export async function fetchBallsBefore(
  id: string,
  beforeSequence: number,
  limit = 30,
): Promise<BallEvent[]> {
  const from = Math.max(0, beforeSequence - limit);
  const data = await fetchBalls(id, from, { limit });
  return data.balls.filter((b) => b.sequence < beforeSequence);
}
