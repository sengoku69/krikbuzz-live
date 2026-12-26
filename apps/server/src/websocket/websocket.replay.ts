import type { BallEvent } from '@krikbuzz/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { toBallEvent } from '../modules/simulator/delivery.service.js';

/** Source of persisted ball events used for replay and gap recovery. */
export interface ReplaySource {
  /** Current highest committed sequence for the match (0 when none). */
  getHighWater(matchId: string): Promise<number>;
  /** Committed balls with sequence in (after, upTo], ascending, at most `limit`. */
  fetchRange(matchId: string, after: number, upTo: number, limit: number): Promise<BallEvent[]>;
  /** Whether a match exists (used to reject unknown match ids). */
  matchExists(matchId: string): Promise<boolean>;
}

/** Bounded batch size so a long replay never loads unbounded history at once. */
export const REPLAY_BATCH_SIZE = 100;

/** PostgreSQL-backed replay reader. The database is the source of truth. */
export function createPrismaReplaySource(prisma: PrismaClient): ReplaySource {
  return {
    async getHighWater(matchId) {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { sequence: true },
      });
      return match?.sequence ?? 0;
    },
    async fetchRange(matchId, after, upTo, limit) {
      const rows = await prisma.ball.findMany({
        where: { matchId, sequence: { gt: after, lte: upTo } },
        orderBy: { sequence: 'asc' },
        take: limit,
      });
      return rows.map(toBallEvent);
    },
    async matchExists(matchId) {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      return Boolean(match);
    },
  };
}
