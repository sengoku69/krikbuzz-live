import type { ExtraType, WicketType } from './enums.js';

export interface BallLabelInput {
  battingRuns: number;
  extras: number;
  isLegal: boolean;
  extraType: ExtraType | null;
  wicketType: WicketType | null;
}

/**
 * Short display label for a delivery in the last-six strip and timeline:
 * "4", "6", "1", "0", "W", "wd", "wd+1", "nb+2", "nb+4", "1lb", "1b", "2nb+wd".
 */
export function ballLabel(ball: BallLabelInput): string {
  if (ball.wicketType) {
    if (ball.extraType === 'WIDE') return 'wd+W';
    if (ball.extraType === 'NO_BALL') return 'nb+W';
    if (ball.extraType === 'BYE') return `${ball.extras}b+W`;
    if (ball.extraType === 'LEG_BYE') return `${ball.extras}lb+W`;
    return 'W';
  }

  switch (ball.extraType) {
    case 'WIDE': {
      const total = ball.extras;
      return total <= 1 ? 'wd' : `wd+${total - 1}`;
    }
    case 'NO_BALL': {
      // Total = 1 (penalty) + bat runs + additional extras.
      const extraPart = ball.extras - 1;
      if (ball.battingRuns === 0 && extraPart === 0) return 'nb';
      if (ball.battingRuns > 0 && extraPart === 0) return `nb+${ball.battingRuns}`;
      if (ball.battingRuns === 0) return `nb+${extraPart}`;
      return `${ball.battingRuns}nb+${extraPart}`;
    }
    case 'BYE':
      return `${ball.extras}b`;
    case 'LEG_BYE':
      return `${ball.extras}lb`;
    default:
      return String(ball.battingRuns);
  }
}

/** Full human-readable description of a delivery for the timeline. */
export function describeBall(ball: BallLabelInput): string {
  if (ball.wicketType) {
    const type = ball.wicketType.replace(/_/g, ' ').toLowerCase();
    return `Wicket — ${type}`;
  }
  switch (ball.extraType) {
    case 'WIDE':
      return ball.extras > 1 ? `Wide, ${ball.extras} runs` : 'Wide';
    case 'NO_BALL':
      return ball.battingRuns > 0 ? `No-ball, ${ball.battingRuns} off the bat` : 'No-ball';
    case 'BYE':
      return `${ball.extras} ${ball.extras === 1 ? 'bye' : 'byes'}`;
    case 'LEG_BYE':
      return `${ball.extras} ${ball.extras === 1 ? 'leg bye' : 'leg byes'}`;
    default:
      if (ball.battingRuns === 0) return 'Dot ball';
      if (ball.battingRuns === 4) return 'Four!';
      if (ball.battingRuns === 6) return 'Six!';
      return `${ball.battingRuns} ${ball.battingRuns === 1 ? 'run' : 'runs'}`;
  }
}
