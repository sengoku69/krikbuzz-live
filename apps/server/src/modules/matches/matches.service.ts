import type { MatchSummary } from '@krikbuzz/shared';
import { LAST_SIX_LIMIT } from '@krikbuzz/shared';
import { getPrisma } from '../../lib/prisma.js';
import { NotFoundError } from '../../utils/errors.js';
import { readSimulatorControl } from '../simulator/simulator.control.js';
import { toMatchSummary } from './matches.mapper.js';
import type { Player } from '../../generated/prisma/client.js';

const matchInclude = {
  homeTeam: true,
  awayTeam: true,
  innings: {
    include: { battingTeam: true, bowlingTeam: true },
    orderBy: { inningsNumber: 'asc' as const },
  },
} as const;

const STATUS_ORDER: Record<string, number> = { LIVE: 0, UPCOMING: 1, COMPLETED: 2 };

/** Loads the current-cycle balls (tail) and the players referenced by innings state. */
async function loadMatchViewInput(match: {
  id: string;
  cycleNumber: number;
  innings: Array<{
    strikerId: string | null;
    nonStrikerId: string | null;
    bowlerId: string | null;
  }>;
}) {
  const prisma = getPrisma();
  const playerIds = new Set<string>();
  for (const inn of match.innings) {
    if (inn.strikerId) playerIds.add(inn.strikerId);
    if (inn.nonStrikerId) playerIds.add(inn.nonStrikerId);
    if (inn.bowlerId) playerIds.add(inn.bowlerId);
  }

  const [balls, players] = await Promise.all([
    prisma.ball.findMany({
      where: { matchId: match.id, cycleNumber: match.cycleNumber },
      orderBy: { sequence: 'asc' },
    }),
    prisma.player.findMany({
      where: { id: { in: [...playerIds] } },
    }),
  ]);

  const playersById = new Map<string, Player>(players.map((p) => [p.id, p]));
  return { currentCycleBalls: balls, playersById };
}

/** Lists all matches, live first, then upcoming, then completed. */
export async function listMatches(): Promise<MatchSummary[]> {
  const prisma = getPrisma();
  const [rows, simulatorControl] = await Promise.all([
    prisma.match.findMany({ include: matchInclude }),
    readSimulatorControl(prisma).catch(() => null),
  ]);

  const summaries = await Promise.all(
    rows.map(async (row) => {
      const viewInput = await loadMatchViewInput(row);
      return toMatchSummary({ match: row, ...viewInput, simulatorControl });
    }),
  );

  return summaries.sort((a, b) => {
    const rank = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    if (rank !== 0) return rank;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Fetches a single match by id or throws 404. */
export async function getMatchById(id: string): Promise<MatchSummary> {
  const prisma = getPrisma();
  const row = await prisma.match.findUnique({ where: { id }, include: matchInclude });
  if (!row) throw new NotFoundError(`Match "${id}" not found`);
  const [viewInput, simulatorControl] = await Promise.all([
    loadMatchViewInput(row),
    readSimulatorControl(prisma).catch(() => null),
  ]);
  return toMatchSummary({ match: row, ...viewInput, simulatorControl });
}

export { LAST_SIX_LIMIT };
