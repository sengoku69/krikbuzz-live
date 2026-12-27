import { BALLS_PER_OVER, MAX_LEGAL_BALLS_PER_INNINGS, WICKETS_ALL_OUT } from '@krikbuzz/shared';
import { computeRunRate, formatOvers } from '@krikbuzz/cricket-engine';
import type {
  EvidenceBatter,
  EvidenceBowler,
  InningsSummaryEvidence,
} from '../ai/ai-provider.interface.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { NotFoundError } from '../../utils/errors.js';

const BOWLER_WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET'];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function strikeRate(runs: number, balls: number): number {
  return balls > 0 ? round2((runs / balls) * 100) : 0;
}

function economy(runs: number, legalBalls: number): number {
  return legalBalls > 0 ? round2((runs * BALLS_PER_OVER) / legalBalls) : 0;
}

/**
 * Builds the verified, database-derived evidence object for an AI innings
 * summary. Every figure is computed from persisted Innings/Ball rows — the
 * model only narrates these facts. Returns null when the innings does not
 * exist.
 */
export async function buildInningsSummaryEvidence(
  prisma: PrismaClient,
  matchId: string,
  inningsId: string,
): Promise<{ evidence: InningsSummaryEvidence; inningsStatus: string } | null> {
  const innings = await prisma.innings.findUnique({
    where: { id: inningsId },
    include: { battingTeam: true, bowlingTeam: true },
  });
  if (!innings || innings.matchId !== matchId) return null;

  const balls = await prisma.ball.findMany({
    where: { inningsId },
    orderBy: { sequence: 'asc' },
  });

  const playerIds = new Set<string>();
  for (const b of balls) {
    if (b.strikerId) playerIds.add(b.strikerId);
    if (b.bowlerId) playerIds.add(b.bowlerId);
    if (b.dismissedBatterId) playerIds.add(b.dismissedBatterId);
  }
  const players = await prisma.player.findMany({ where: { id: { in: [...playerIds] } } });
  const playerName = new Map(players.map((p) => [p.id, p.name]));

  // ── Aggregates from persisted deliveries ───────────────────────────────────
  const batterMap = new Map<
    string,
    { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }
  >();
  const bowlerMap = new Map<
    string,
    { name: string; legalBalls: number; runsConceded: number; wickets: number }
  >();
  const overRuns = new Map<number, number>();
  const overWickets = new Map<number, number>();
  const fallOfWickets: InningsSummaryEvidence['fallOfWickets'] = [];
  let cumulativeRuns = 0;
  let cumulativeWickets = 0;
  let fours = 0;
  let sixes = 0;
  let boundaryRuns = 0;
  let dotBalls = 0;

  // Partnership tracking: reset when a wicket falls.
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  let partnershipBatters = new Set<string>();
  let topPartnership: InningsSummaryEvidence['topPartnership'] = null;
  const closePartnership = () => {
    if (partnershipRuns > 0 || partnershipBalls > 0) {
      if (!topPartnership || partnershipRuns > topPartnership.runs) {
        topPartnership = {
          runs: partnershipRuns,
          balls: partnershipBalls,
          batters: [...partnershipBatters],
        };
      }
    }
    partnershipRuns = 0;
    partnershipBalls = 0;
    partnershipBatters = new Set<string>();
  };

  for (const b of balls) {
    cumulativeRuns += b.totalRuns;
    overRuns.set(b.overNumber, (overRuns.get(b.overNumber) ?? 0) + b.totalRuns);
    const isWide = b.extraType === 'WIDE';
    const isBye = b.extraType === 'BYE' || b.extraType === 'LEG_BYE';
    const isLegal = b.isLegal;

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
      if (isLegal) entry.legalBalls += 1;
      if (!isBye) entry.runsConceded += b.totalRuns;
      if (b.wicketType && BOWLER_WICKET_TYPES.includes(b.wicketType)) entry.wickets += 1;
      bowlerMap.set(b.bowlerId, entry);
    }

    if (isLegal && b.battingRuns === 0 && !b.extraType) dotBalls += 1;
    if (!isWide && !isBye) {
      if (b.battingRuns === 4) {
        fours += 1;
        boundaryRuns += 4;
      }
      if (b.battingRuns === 6) {
        sixes += 1;
        boundaryRuns += 6;
      }
    }

    partnershipRuns += b.totalRuns;
    if (isLegal) partnershipBalls += 1;
    if (b.strikerId) partnershipBatters.add(playerName.get(b.strikerId) ?? 'Batter');
    if (b.nonStrikerId) partnershipBatters.add(playerName.get(b.nonStrikerId) ?? 'Batter');

    if (b.wicketType && b.wicketType !== 'RETIRED_HURT') {
      cumulativeWickets += 1;
      overWickets.set(b.overNumber, (overWickets.get(b.overNumber) ?? 0) + 1);
      fallOfWickets.push({
        wicket: cumulativeWickets,
        runs: cumulativeRuns,
        over: `${b.overNumber}.${b.deliveryNumber}`,
        batter: b.dismissedBatterId
          ? (playerName.get(b.dismissedBatterId) ?? 'Batter')
          : (playerName.get(b.strikerId ?? '') ?? 'Batter'),
      });
      closePartnership();
    }
  }
  closePartnership();

  const batters: EvidenceBatter[] = [...batterMap.values()]
    .map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: strikeRate(b.runs, b.balls),
      out: b.out,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name));

  const bowlers: EvidenceBowler[] = [...bowlerMap.values()]
    .map((b) => ({
      name: b.name,
      overs: formatOvers(b.legalBalls),
      legalBalls: b.legalBalls,
      runsConceded: b.runsConceded,
      wickets: b.wickets,
      economy: economy(b.runsConceded, b.legalBalls),
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name),
    );

  // Over progression (cumulative after each over that has deliveries).
  const oversPlayed = [...overRuns.keys()].sort((a, b) => a - b);
  const overProgression: InningsSummaryEvidence['overProgression'] = [];
  let runningRuns = 0;
  let runningWickets = 0;
  let bestOver: InningsSummaryEvidence['bestOver'] = null;
  for (const over of oversPlayed) {
    const runs = overRuns.get(over) ?? 0;
    runningRuns += runs;
    runningWickets += overWickets.get(over) ?? 0;
    overProgression.push({
      over,
      runs,
      cumulativeRuns: runningRuns,
      cumulativeWickets: runningWickets,
    });
    if (!bestOver || runs > bestOver.runs) bestOver = { over, runs };
  }

  // Innings ending + first innings context (2nd innings only).
  let firstInnings: InningsSummaryEvidence['firstInnings'] = null;
  let target: number | null = null;
  let ending: string;
  if (innings.wickets >= WICKETS_ALL_OUT) {
    ending = 'All out';
  } else if (innings.legalBalls >= MAX_LEGAL_BALLS_PER_INNINGS) {
    ending = 'Overs completed';
  } else if (innings.status === 'COMPLETED') {
    ending = 'Innings declared complete';
  } else {
    ending = 'Innings in progress';
  }

  if (innings.inningsNumber === 2) {
    const first = await prisma.innings.findFirst({
      where: { matchId, cycleNumber: innings.cycleNumber, inningsNumber: 1 },
      include: { battingTeam: true },
    });
    if (first) {
      firstInnings = {
        team: first.battingTeam.name,
        runs: first.totalRuns,
        wickets: first.wickets,
        overs: formatOvers(first.legalBalls),
      };
      target = first.totalRuns + 1;
      if (innings.totalRuns >= target) ending = 'Target reached';
      else if (ending === 'Innings declared complete') ending = 'Chase fell short';
    }
  }

  const totalRuns = innings.totalRuns;
  const evidence: InningsSummaryEvidence = {
    matchId,
    cycleNumber: innings.cycleNumber,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam.name,
    bowlingTeam: innings.bowlingTeam.name,
    totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: computeRunRate(totalRuns, innings.legalBalls),
    target,
    ending,
    firstInnings,
    topBatters: batters.slice(0, 4),
    topBowlers: bowlers.slice(0, 3),
    boundaryRuns: {
      fours,
      sixes,
      runs: boundaryRuns,
      sharePercent: totalRuns > 0 ? round2((boundaryRuns / totalRuns) * 100) : 0,
    },
    fallOfWickets,
    overProgression,
    bestOver,
    topPartnership,
    dotBalls,
  };

  return { evidence, inningsStatus: innings.status };
}

/** Throws 404 when the innings does not belong to the match. */
export async function assertInningsBelongsToMatch(
  prisma: PrismaClient,
  matchId: string,
  inningsId: string,
): Promise<void> {
  const innings = await prisma.innings.findUnique({
    where: { id: inningsId },
    select: { matchId: true },
  });
  if (!innings || innings.matchId !== matchId) {
    throw new NotFoundError(`Innings "${inningsId}" not found for match "${matchId}"`);
  }
}
