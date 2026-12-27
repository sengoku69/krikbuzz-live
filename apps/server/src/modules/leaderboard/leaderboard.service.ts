import { rankLeaderboard, type LeaderboardEntry, type LeaderboardResponse } from '@krikbuzz/shared';
import { getPrisma } from '../../lib/prisma.js';
import { AppError } from '../../utils/errors.js';

/**
 * Match leaderboard aggregated across every innings and cycle of the match.
 *
 * - Only SCORED predictions count (pending/void predictions award no points).
 * - `totalPredictions` is the number of scored predictions.
 * - Ranking: points desc → exact desc → adjacent desc → earliest achievement
 *   of the tied score → userId asc (deterministic), standard competition
 *   ranking (1, 1, 3).
 * - Only public fields are returned (no email or auth data).
 */
export async function getLeaderboard(matchId: string): Promise<LeaderboardResponse> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) throw new AppError(404, 'MATCH_NOT_FOUND', `Match "${matchId}" not found`);

  const scored = { matchId, status: 'SCORED' as const };

  const [totals, exactRows, adjacentRows, positiveRows, earliestRows] = await Promise.all([
    prisma.prediction.groupBy({
      by: ['userId'],
      where: scored,
      _sum: { points: true },
      _count: { _all: true },
    }),
    prisma.prediction.groupBy({
      by: ['userId'],
      where: { ...scored, points: 10 },
      _count: { _all: true },
    }),
    prisma.prediction.groupBy({
      by: ['userId'],
      where: { ...scored, points: 3 },
      _count: { _all: true },
    }),
    prisma.prediction.groupBy({
      by: ['userId'],
      where: { ...scored, points: { gt: 0 } },
      _max: { scoredAt: true },
    }),
    prisma.prediction.groupBy({
      by: ['userId'],
      where: scored,
      _min: { scoredAt: true },
    }),
  ]);

  if (totals.length === 0) {
    return { matchId, leaderboard: [], generatedAt: new Date().toISOString() };
  }

  const exactByUser = new Map(exactRows.map((r) => [r.userId, r._count._all]));
  const adjacentByUser = new Map(adjacentRows.map((r) => [r.userId, r._count._all]));
  const positiveByUser = new Map(positiveRows.map((r) => [r.userId, r._max.scoredAt]));
  const earliestByUser = new Map(earliestRows.map((r) => [r.userId, r._min.scoredAt]));

  const userIds = totals.map((t) => t.userId);
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true },
  });
  const nameByUser = new Map(users.map((u) => [u.id, u.name]));

  const ranked = rankLeaderboard(
    totals.map((row) => {
      const positiveAt = positiveByUser.get(row.userId) ?? null;
      const earliestAt = earliestByUser.get(row.userId) ?? null;
      const achievedAt = (positiveAt ?? earliestAt)?.toISOString() ?? null;
      return {
        userId: row.userId,
        name: nameByUser.get(row.userId) ?? 'Fan',
        points: row._sum.points ?? 0,
        exactPredictions: exactByUser.get(row.userId) ?? 0,
        adjacentPredictions: adjacentByUser.get(row.userId) ?? 0,
        totalPredictions: row._count._all,
        achievedAt,
      };
    }),
  );

  const leaderboard: LeaderboardEntry[] = ranked.map((entry) => ({
    rank: entry.rank,
    userId: entry.userId,
    name: entry.name,
    points: entry.points,
    exactPredictions: entry.exactPredictions,
    adjacentPredictions: entry.adjacentPredictions,
    totalPredictions: entry.totalPredictions,
  }));

  return { matchId, leaderboard, generatedAt: new Date().toISOString() };
}
