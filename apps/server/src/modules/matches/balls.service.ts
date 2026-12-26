import type { BallEvent, BallsResponse } from '@krikbuzz/shared';
import { getPrisma } from '../../lib/prisma.js';
import { NotFoundError } from '../../utils/errors.js';
import { toBallEvent } from '../simulator/delivery.service.js';

export interface ListBallsOptions {
  since: number;
  limit: number;
}

/**
 * Returns committed balls for a match with `sequence > since`, in ascending
 * sequence order. `hasMore` is true when more balls exist beyond `limit`.
 */
export async function listBalls(
  matchId: string,
  options: ListBallsOptions,
): Promise<BallsResponse> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  const rows = await prisma.ball.findMany({
    where: { matchId, sequence: { gt: options.since } },
    orderBy: { sequence: 'asc' },
    take: options.limit + 1,
  });

  const hasMore = rows.length > options.limit;
  const balls: BallEvent[] = rows.slice(0, options.limit).map(toBallEvent);

  return {
    matchId,
    balls,
    lastSequence: balls.length > 0 ? balls[balls.length - 1]!.sequence : options.since,
    hasMore,
  };
}
