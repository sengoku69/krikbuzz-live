/**
 * Pure leaderboard ranking helpers.
 *
 * Ranking criteria (in order):
 *   1. Total points, descending.
 *   2. Exact predictions, descending.
 *   3. Adjacent predictions, descending.
 *   4. Earliest achievement of the tied score (ascending timestamp).
 *   5. Stable deterministic tie-breaker: userId ascending.
 *
 * Standard competition ranking is used: equal ranking keys share a rank and
 * the next distinct entry skips (1, 1, 3).
 */
export interface LeaderboardRankable {
  userId: string;
  points: number;
  exactPredictions: number;
  adjacentPredictions: number;
  /** ISO timestamp when the user reached their current points total (null if unknown). */
  achievedAt: string | null;
}

function achievedAtMs(entry: LeaderboardRankable): number {
  if (!entry.achievedAt) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(entry.achievedAt);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/** Compares two entries on the ranking criteria only (0 = tied). */
export function compareLeaderboardRanking(a: LeaderboardRankable, b: LeaderboardRankable): number {
  if (a.points !== b.points) return b.points - a.points;
  if (a.exactPredictions !== b.exactPredictions) {
    return b.exactPredictions - a.exactPredictions;
  }
  if (a.adjacentPredictions !== b.adjacentPredictions) {
    return b.adjacentPredictions - a.adjacentPredictions;
  }
  const aAt = achievedAtMs(a);
  const bAt = achievedAtMs(b);
  if (aAt !== bAt) return aAt < bAt ? -1 : 1;
  return 0;
}

/** Returns a new array sorted with ranks assigned (standard competition ranking). */
export function rankLeaderboard<T extends LeaderboardRankable>(
  entries: readonly T[],
): Array<T & { rank: number }> {
  const sorted = [...entries].sort((a, b) => {
    const cmp = compareLeaderboardRanking(a, b);
    if (cmp !== 0) return cmp;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });

  let currentRank = 1;
  return sorted.map((entry, index) => {
    if (index > 0) {
      const previous = sorted[index - 1]!;
      if (compareLeaderboardRanking(previous, entry) !== 0) {
        currentRank = index + 1;
      }
    }
    return { ...entry, rank: currentRank };
  });
}
