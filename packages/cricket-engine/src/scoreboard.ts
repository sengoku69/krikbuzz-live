import { BALLS_PER_OVER, WICKETS_ALL_OUT, type MatchResult } from '@krikbuzz/shared';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Converts legal balls to a cricket overs display string, e.g. 7 -> "1.1". */
export function formatOvers(legalBalls: number): string {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new RangeError('legalBalls must be a non-negative integer');
  }
  const overs = Math.floor(legalBalls / BALLS_PER_OVER);
  const balls = legalBalls % BALLS_PER_OVER;
  return `${overs}.${balls}`;
}

/** Runs per over. Returns 0 when no legal balls have been bowled. */
export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runs * BALLS_PER_OVER) / legalBalls);
}

/** Runs per over a chasing side needs from the remaining legal balls. */
export function computeRequiredRunRate(
  runsNeeded: number,
  legalBallsRemaining: number,
): number | null {
  if (legalBallsRemaining <= 0) return null;
  if (runsNeeded <= 0) return 0;
  return round2((runsNeeded * BALLS_PER_OVER) / legalBallsRemaining);
}

/** Legal deliveries remaining in an innings. */
export function computeBallsRemaining(legalBalls: number, maxLegalBalls: number): number {
  return Math.max(0, maxLegalBalls - legalBalls);
}

/** True when an innings is finished (all out or maximum overs bowled). */
export function isInningsComplete(
  wickets: number,
  legalBalls: number,
  maxLegalBalls: number,
): boolean {
  return wickets >= WICKETS_ALL_OUT || legalBalls >= maxLegalBalls;
}

/** Innings target for the side batting second: first-innings runs + 1. */
export function targetFor(firstInningsRuns: number): number {
  return firstInningsRuns + 1;
}

export interface MatchResultInput {
  firstInningsRuns: number;
  secondInningsRuns: number;
  secondInningsWickets: number;
  secondInningsLegalBalls: number;
  maxLegalBalls: number;
}

/**
 * Determines the match result from the two innings totals.
 * A chase is won as soon as the chasing side passes the first-innings score;
 * a tie only counts once the second innings is complete.
 */
export function evaluateMatchResult(input: MatchResultInput): MatchResult {
  const {
    firstInningsRuns,
    secondInningsRuns,
    secondInningsWickets,
    secondInningsLegalBalls,
    maxLegalBalls,
  } = input;

  if (secondInningsRuns > firstInningsRuns) return 'CHASING_WON';

  const secondComplete = isInningsComplete(
    secondInningsWickets,
    secondInningsLegalBalls,
    maxLegalBalls,
  );
  if (!secondComplete) return 'IN_PROGRESS';

  if (secondInningsRuns === firstInningsRuns) return 'TIE';
  return 'DEFENDING_WON';
}
