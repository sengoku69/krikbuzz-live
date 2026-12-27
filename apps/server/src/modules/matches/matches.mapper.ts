import type {
  BallEvent,
  BatterState,
  BowlerState,
  InningsSummary,
  MatchResult,
  MatchSummary,
  PlayerSummary,
  TeamSummary,
} from '@krikbuzz/shared';
import { LAST_SIX_LIMIT } from '@krikbuzz/shared';
import type { Ball, Innings, Match, Player, Team } from '../../generated/prisma/client.js';
import { toBallEvent } from '../simulator/delivery.service.js';
import type { SimulatorControlState } from '../simulator/simulator.control.js';
import { simulatorStateForMatch } from '../simulator/simulator.state.js';

type TeamLike = Pick<Team, 'id' | 'name' | 'shortName' | 'primaryColor'>;
type PlayerLike = Pick<Player, 'id' | 'name' | 'shortName' | 'role' | 'teamId'>;

const BOWLER_WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET'];

export function toTeamSummary(team: TeamLike): TeamSummary {
  return {
    id: team.id,
    name: team.name,
    shortName: team.shortName,
    primaryColor: team.primaryColor,
  };
}

export function toPlayerSummary(player: PlayerLike): PlayerSummary {
  return {
    id: player.id,
    name: player.name,
    shortName: player.shortName,
    role: player.role,
    teamId: player.teamId,
  };
}

type InningsWithTeams = Innings & { battingTeam: TeamLike; bowlingTeam: TeamLike };

export function toInningsSummary(innings: InningsWithTeams): InningsSummary {
  return {
    id: innings.id,
    cycleNumber: innings.cycleNumber,
    inningsNumber: innings.inningsNumber,
    status: innings.status,
    battingTeam: toTeamSummary(innings.battingTeam),
    bowlingTeam: toTeamSummary(innings.bowlingTeam),
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    startedAt: innings.startedAt?.toISOString() ?? null,
    completedAt: innings.completedAt?.toISOString() ?? null,
  };
}

/** Aggregates a batter's innings figures from the persisted balls. */
function batterFigures(player: PlayerLike | null, balls: Ball[]): BatterState | null {
  if (!player) return null;
  let runs = 0;
  let faced = 0;
  let fours = 0;
  let sixes = 0;
  let out = false;

  for (const ball of balls) {
    const isWide = ball.extraType === 'WIDE';
    const isBye = ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE';

    if (ball.strikerId === player.id) {
      if (!isWide) faced += 1;
      if (!isBye) {
        runs += ball.battingRuns;
        if (ball.battingRuns === 4) fours += 1;
        if (ball.battingRuns === 6) sixes += 1;
      }
    }
    if (ball.dismissedBatterId === player.id && ball.wicketType) out = true;
  }

  return { player: toPlayerSummary(player), runs, balls: faced, fours, sixes, out };
}

/** Aggregates a bowler's figures from the persisted balls. */
function bowlerFigures(player: PlayerLike | null, balls: Ball[]): BowlerState | null {
  if (!player) return null;
  let legalBalls = 0;
  let runsConceded = 0;
  let wickets = 0;
  const overRuns = new Map<number, number>();
  const overHasLegal = new Map<number, boolean>();

  for (const ball of balls) {
    if (ball.bowlerId !== player.id) continue;
    const isBye = ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE';

    if (ball.isLegal) {
      legalBalls += 1;
      overHasLegal.set(ball.overNumber, true);
    }
    if (!isBye) runsConceded += ball.totalRuns;
    if (ball.wicketType && BOWLER_WICKET_TYPES.includes(ball.wicketType)) {
      wickets += 1;
    }
    overRuns.set(
      ball.overNumber,
      (overRuns.get(ball.overNumber) ?? 0) + (isBye ? 0 : ball.totalRuns),
    );
  }

  let maidens = 0;
  for (const [over, runs] of overRuns) {
    if (runs === 0 && overHasLegal.get(over)) maidens += 1;
  }

  return { player: toPlayerSummary(player), legalBalls, runsConceded, wickets, maidens };
}

type MatchWithRelations = Match & {
  homeTeam: TeamLike;
  awayTeam: TeamLike;
  innings: InningsWithTeams[];
};

export interface MatchViewInput {
  match: MatchWithRelations;
  /** Balls of the current cycle (ascending order). */
  currentCycleBalls: Ball[];
  playersById: Map<string, Player>;
  /** Shared simulator control row (for API instances without a local worker). */
  simulatorControl?: SimulatorControlState | null;
}

export function toMatchSummary({
  match,
  currentCycleBalls,
  playersById,
  simulatorControl,
}: MatchViewInput): MatchSummary {
  const currentInnings = match.innings.find(
    (i) => i.inningsNumber === match.currentInnings && i.cycleNumber === match.cycleNumber,
  );
  const firstInnings = match.innings.find(
    (i) => i.inningsNumber === 1 && i.cycleNumber === match.cycleNumber,
  );

  const currentInningsBalls = currentInnings
    ? currentCycleBalls.filter((b) => b.inningsId === currentInnings.id)
    : [];

  const striker = currentInnings?.strikerId
    ? (playersById.get(currentInnings.strikerId) ?? null)
    : null;
  const nonStriker = currentInnings?.nonStrikerId
    ? (playersById.get(currentInnings.nonStrikerId) ?? null)
    : null;
  const bowler = currentInnings?.bowlerId
    ? (playersById.get(currentInnings.bowlerId) ?? null)
    : null;

  let runsRequired: number | null = null;
  if (match.currentInnings === 2 && firstInnings && match.status === 'LIVE') {
    runsRequired = Math.max(0, firstInnings.totalRuns + 1 - match.currentScore);
  }

  const maxLegalBalls = 120;
  const ballsRemaining = Math.max(0, maxLegalBalls - match.legalBalls);

  const recentBalls: BallEvent[] = currentCycleBalls
    .slice(-LAST_SIX_LIMIT)
    .map((ball) => toBallEvent(ball));

  return {
    id: match.id,
    title: match.title,
    venue: match.venue,
    status: match.status,
    homeTeam: toTeamSummary(match.homeTeam),
    awayTeam: toTeamSummary(match.awayTeam),
    cycleNumber: match.cycleNumber,
    currentInnings: match.currentInnings,
    currentScore: match.currentScore,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    sequence: match.sequence,
    runsRequired,
    ballsRemaining,
    result: (match.result ?? null) as MatchResult | null,
    startedAt: match.startedAt?.toISOString() ?? null,
    completedAt: match.completedAt?.toISOString() ?? null,
    createdAt: match.createdAt.toISOString(),
    updatedAt: match.updatedAt.toISOString(),
    innings: [...match.innings]
      .filter((i) => i.cycleNumber === match.cycleNumber)
      .sort((a, b) => a.inningsNumber - b.inningsNumber)
      .map(toInningsSummary),
    batting: {
      striker: batterFigures(striker, currentInningsBalls),
      nonStriker: batterFigures(nonStriker, currentInningsBalls),
    },
    bowler: bowlerFigures(bowler, currentInningsBalls),
    recentBalls,
    simulator: simulatorStateForMatch(match, simulatorControl),
  };
}
