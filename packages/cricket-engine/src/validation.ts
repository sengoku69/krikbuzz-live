import {
  type DeliveryInput,
  type DeliveryOutcome,
  type ExtraType,
  type WicketType,
} from '@krikbuzz/shared';

/** Thrown when a delivery is not a legal combination of cricket events. */
export class DeliveryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeliveryValidationError';
  }
}

/** Wicket types that are impossible off a wide. */
const WIDE_FORBIDDEN_WICKETS: WicketType[] = ['BOWLED', 'CAUGHT', 'LBW', 'HIT_WICKET'];

/** Wicket types that are impossible off a no-ball. */
const NO_BALL_FORBIDDEN_WICKETS: WicketType[] = [
  'BOWLED',
  'CAUGHT',
  'LBW',
  'STUMPED',
  'HIT_WICKET',
];

/** Wicket types allowed when the batter did not hit the ball (byes/leg-byes). */
const RUN_OUT_ONLY: WicketType[] = ['RUN_OUT', 'RETIRED_HURT', 'OTHER'];

/** Extra type stored on the Ball row for each delivery kind. */
export function extraTypeFor(delivery: DeliveryInput): ExtraType | null {
  switch (delivery.kind) {
    case 'WIDE':
      return 'WIDE';
    case 'NO_BALL':
      return 'NO_BALL';
    case 'BYE':
      return 'BYE';
    case 'LEG_BYE':
      return 'LEG_BYE';
    default:
      return null;
  }
}

/** A delivery is legal unless it is a wide or a no-ball. */
export function isLegalDelivery(delivery: DeliveryInput): boolean {
  return delivery.kind !== 'WIDE' && delivery.kind !== 'NO_BALL';
}

/**
 * Validates that a delivery is a possible cricket event. Throws a
 * `DeliveryValidationError` describing the problem when it is not.
 */
export function validateDelivery(delivery: DeliveryInput): void {
  const { kind, battingRuns, extraRuns = 0, wicketType = null } = delivery;

  if (!Number.isInteger(battingRuns) || battingRuns < 0 || battingRuns > 6) {
    throw new DeliveryValidationError('battingRuns must be an integer between 0 and 6');
  }
  if (!Number.isInteger(extraRuns) || extraRuns < 0 || extraRuns > 7) {
    throw new DeliveryValidationError('extraRuns must be an integer between 0 and 7');
  }

  switch (kind) {
    case 'WIDE':
      if (battingRuns !== 0) {
        throw new DeliveryValidationError('A wide delivery cannot have runs off the bat');
      }
      if (wicketType && WIDE_FORBIDDEN_WICKETS.includes(wicketType)) {
        throw new DeliveryValidationError(`A batter cannot be ${wicketType} off a wide`);
      }
      break;
    case 'NO_BALL':
      if (wicketType && NO_BALL_FORBIDDEN_WICKETS.includes(wicketType)) {
        throw new DeliveryValidationError(`A batter cannot be ${wicketType} off a no-ball`);
      }
      break;
    case 'BYE':
    case 'LEG_BYE':
      if (battingRuns !== 0) {
        throw new DeliveryValidationError(
          `A ${kind === 'BYE' ? 'bye' : 'leg-bye'} has no runs off the bat`,
        );
      }
      if (extraRuns < 1) {
        throw new DeliveryValidationError(
          `A ${kind === 'BYE' ? 'bye' : 'leg-bye'} needs at least one run`,
        );
      }
      if (wicketType && !RUN_OUT_ONLY.includes(wicketType)) {
        throw new DeliveryValidationError(`Only a run out is possible off a ${kind.toLowerCase()}`);
      }
      break;
    case 'NORMAL':
      if (extraRuns !== 0) {
        throw new DeliveryValidationError(
          'Normal deliveries cannot carry extra runs; use an extra kind',
        );
      }
      break;
  }

  if (wicketType && !delivery.dismissedBatter) {
    throw new DeliveryValidationError('dismissedBatter is required when a wicket is recorded');
  }
  if (!wicketType && delivery.dismissedBatter) {
    throw new DeliveryValidationError('dismissedBatter cannot be set without a wicketType');
  }
}

/** Computes the runs breakdown for a validated delivery. */
export function scoreDelivery(delivery: DeliveryInput): {
  battingRuns: number;
  extras: number;
  totalRuns: number;
} {
  validateDelivery(delivery);
  const extraRuns = delivery.extraRuns ?? 0;
  const battingRuns = delivery.battingRuns;

  let extras: number;
  switch (delivery.kind) {
    case 'WIDE':
      // 1-run wide penalty plus any runs run on the wide.
      extras = 1 + extraRuns;
      break;
    case 'NO_BALL':
      // 1-run no-ball penalty plus any byes/leg-byes run off it.
      extras = 1 + extraRuns;
      break;
    case 'BYE':
    case 'LEG_BYE':
      extras = extraRuns;
      break;
    default:
      extras = 0;
  }

  return { battingRuns, extras, totalRuns: battingRuns + extras };
}

/** Number of runs physically run by the batters (drives strike rotation). */
export function runsRun(delivery: DeliveryInput): number {
  return delivery.battingRuns + (delivery.extraRuns ?? 0);
}

export type { DeliveryOutcome };
