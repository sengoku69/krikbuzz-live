import { MAX_LEGAL_BALLS_PER_INNINGS, ballLabel, describeBall } from '@krikbuzz/shared';
import type { MatchEvidence } from '../ai/ai-provider.interface.js';
import { computeRequiredRunRate, computeRunRate, formatOvers } from '@krikbuzz/cricket-engine';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { NotFoundError } from '../../utils/errors.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface EvidenceBatterAcc {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

interface EvidenceBowlerAcc {
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
}

/**
 * Builds the structured, database-derived evidence object for Ask the Match.
 * The AI only ever sees this object — never raw SQL or credentials.
 */
export async function buildMatchEvidence(
  prisma: PrismaClient,
  matchId: string,
): Promise<MatchEvidence> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: { homeTeam: true, awayTeam: true },
  });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  const inningsRows = await prisma.innings.findMany({
    where: { matchId, cycleNumber: match.cycleNumber },
    include: { battingTeam: true, bowlingTeam: true },
    orderBy: { inningsNumber: 'asc' },
  });

  const activeInnings =
    inningsRows.find((i) => i.inningsNumber === match.currentInnings) ??
    inningsRows[inningsRows.length - 1] ??
    null;

  const innings = inningsRows.map((inn) => ({
    inningsNumber: inn.inningsNumber,
    battingTeam: inn.battingTeam.name,
    runs: inn.totalRuns,
    wickets: inn.wickets,
    overs: formatOvers(inn.legalBalls),
    runRate: computeRunRate(inn.totalRuns, inn.legalBalls),
    status: inn.status,
  }));

  let currentInnings: MatchEvidence['currentInnings'] = null;
  if (activeInnings) {
    currentInnings = {
      inningsNumber: activeInnings.inningsNumber,
      battingTeam: activeInnings.battingTeam.name,
      bowlingTeam: activeInnings.bowlingTeam.name,
      runs: activeInnings.totalRuns,
      wickets: activeInnings.wickets,
      legalBalls: activeInnings.legalBalls,
      overs: formatOvers(activeInnings.legalBalls),
      runRate: computeRunRate(activeInnings.totalRuns, activeInnings.legalBalls),
      status: activeInnings.status,
    };
  }

  let chase: MatchEvidence['chase'] = null;
  if (activeInnings && activeInnings.inningsNumber === 2) {
    const first = inningsRows.find((i) => i.inningsNumber === 1);
    if (first) {
      const target = first.totalRuns + 1;
      const runsRequired = Math.max(0, target - activeInnings.totalRuns);
      const ballsRemaining = Math.max(0, MAX_LEGAL_BALLS_PER_INNINGS - activeInnings.legalBalls);
      chase = {
        target,
        runsRequired,
        ballsRemaining,
        requiredRunRate: computeRequiredRunRate(runsRequired, ballsRemaining),
      };
    }
  }

  const balls = activeInnings
    ? await prisma.ball.findMany({
        where: { inningsId: activeInnings.id },
        orderBy: { sequence: 'asc' },
      })
    : [];

  const playerIds = new Set<string>();
  for (const b of balls) {
    if (b.strikerId) playerIds.add(b.strikerId);
    if (b.bowlerId) playerIds.add(b.bowlerId);
    if (b.dismissedBatterId) playerIds.add(b.dismissedBatterId);
  }
  if (activeInnings?.strikerId) playerIds.add(activeInnings.strikerId);
  if (activeInnings?.nonStrikerId) playerIds.add(activeInnings.nonStrikerId);
  const players = await prisma.player.findMany({ where: { id: { in: [...playerIds] } } });
  const playerName = new Map(players.map((p) => [p.id, p.name]));

  const batterMap = new Map<string, EvidenceBatterAcc>();
  const bowlerMap = new Map<string, EvidenceBowlerAcc>();
  const fallOfWickets: MatchEvidence['fallOfWickets'] = [];
  let cumulativeRuns = 0;
  let wicketCount = 0;

  for (const b of balls) {
    cumulativeRuns += b.totalRuns;
    const isWide = b.extraType === 'WIDE';
    const isBye = b.extraType === 'BYE' || b.extraType === 'LEG_BYE';

    if (b.strikerId) {
      const entry = batterMap.get(b.strikerId) ?? {
        name: playerName.get(b.strikerId) ?? 'Batter',
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
      };
      if (!isWide) entry.balls += 1;
      if (!isBye) {
        entry.runs += b.battingRuns;
        if (b.battingRuns === 4) entry.fours += 1;
        if (b.battingRuns === 6) entry.sixes += 1;
      }
      if (b.dismissedBatterId === b.strikerId && b.wicketType) entry.out = true;
      batterMap.set(b.strikerId, entry);
    }
    if (b.bowlerId) {
      const entry = bowlerMap.get(b.bowlerId) ?? {
        name: playerName.get(b.bowlerId) ?? 'Bowler',
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
      };
      if (b.isLegal) entry.legalBalls += 1;
      if (!isBye) entry.runsConceded += b.totalRuns;
      if (
        b.wicketType &&
        ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET'].includes(b.wicketType)
      ) {
        entry.wickets += 1;
      }
      bowlerMap.set(b.bowlerId, entry);
    }
    if (b.wicketType && b.wicketType !== 'RETIRED_HURT') {
      wicketCount += 1;
      fallOfWickets.push({
        wicket: wicketCount,
        runs: cumulativeRuns,
        over: `${b.overNumber}.${b.deliveryNumber}`,
        batter: b.dismissedBatterId ? (playerName.get(b.dismissedBatterId) ?? 'Batter') : 'Batter',
      });
    }
  }

  const batters = [...batterMap.values()]
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? round2((b.runs / b.balls) * 100) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));

  const bowlers = [...bowlerMap.values()]
    .map((b) => ({
      name: b.name,
      overs: formatOvers(b.legalBalls),
      legalBalls: b.legalBalls,
      runsConceded: b.runsConceded,
      wickets: b.wickets,
      economy: b.legalBalls > 0 ? round2((b.runsConceded * 6) / b.legalBalls) : 0,
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name),
    );

  const topScorer = batters.find((b) => b.balls > 0) ?? null;
  const topBowler = bowlers.find((b) => b.legalBalls > 0) ?? null;

  let lastOver: MatchEvidence['lastOver'] = null;
  if (balls.length > 0) {
    const maxOver = balls[balls.length - 1]!.overNumber;
    const overBalls = balls.filter((b) => b.overNumber === maxOver);
    lastOver = {
      overNumber: maxOver,
      runs: overBalls.reduce((sum, b) => sum + b.totalRuns, 0),
      wickets: overBalls.filter((b) => b.wicketType && b.wicketType !== 'RETIRED_HURT').length,
      deliveries: overBalls.map((b) =>
        ballLabel({
          battingRuns: b.battingRuns,
          extras: b.extras,
          isLegal: b.isLegal,
          extraType: b.extraType,
          wicketType: b.wicketType,
        }),
      ),
    };
  }

  const recentDeliveries = balls.slice(-12).map((b) => ({
    seq: b.sequence,
    over: `${b.overNumber}.${b.deliveryNumber}`,
    label: ballLabel({
      battingRuns: b.battingRuns,
      extras: b.extras,
      isLegal: b.isLegal,
      extraType: b.extraType,
      wicketType: b.wicketType,
    }),
    description: describeBall({
      battingRuns: b.battingRuns,
      extras: b.extras,
      isLegal: b.isLegal,
      extraType: b.extraType,
      wicketType: b.wicketType,
    }),
    runs: b.totalRuns,
  }));

  let partnership: MatchEvidence['partnership'] = null;
  if (activeInnings && balls.length > 0) {
    let lastWicketIndex = -1;
    for (let i = balls.length - 1; i >= 0; i -= 1) {
      const wt = balls[i]!.wicketType;
      if (wt && wt !== 'RETIRED_HURT') {
        lastWicketIndex = i;
        break;
      }
    }
    const sinceWicket = balls.slice(lastWicketIndex + 1);
    if (sinceWicket.length > 0) {
      const batterNames = [activeInnings.strikerId, activeInnings.nonStrikerId]
        .filter((id): id is string => Boolean(id))
        .map((id) => playerName.get(id))
        .filter((n): n is string => Boolean(n));
      partnership = {
        runs: sinceWicket.reduce((sum, b) => sum + b.totalRuns, 0),
        balls: sinceWicket.length,
        batters: batterNames,
      };
    }
  }

  return {
    match: {
      id: match.id,
      title: match.title,
      status: match.status,
      venue: match.venue,
      cycleNumber: match.cycleNumber,
      result: match.result,
    },
    currentInnings,
    innings,
    chase,
    topScorer,
    batters,
    topBowler,
    bowlers,
    lastOver,
    recentDeliveries,
    fallOfWickets,
    partnership,
  };
}

/** Evidence section names the assistant may cite as sources. */
export const EVIDENCE_SOURCES = [
  'match',
  'currentInnings',
  'innings',
  'chase',
  'topScorer',
  'batters',
  'topBowler',
  'bowlers',
  'lastOver',
  'recentDeliveries',
  'fallOfWickets',
  'partnership',
] as const;
