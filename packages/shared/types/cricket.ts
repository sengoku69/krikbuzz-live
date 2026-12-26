import type { WicketType } from '../constants/enums.js';
import type { DeliveryKind } from '../constants/enums.js';

/** Which batter was dismissed on a delivery. */
export type DismissedBatter = 'STRIKER' | 'NON_STRIKER';

/**
 * A single delivery as it is about to be applied to an innings.
 *
 * `battingRuns` are runs scored off the bat. `extraRuns` are additional runs
 * beyond the automatic wide/no-ball penalty (runs run on a wide, byes off a
 * no-ball, etc.). The engine derives the penalty and total itself.
 */
export interface DeliveryInput {
  kind: DeliveryKind;
  /** Runs scored off the bat. Must be 0 for WIDE, BYE and LEG_BYE. */
  battingRuns: number;
  /** Additional extras beyond the automatic wide/no-ball penalty. */
  extraRuns?: number;
  wicketType?: WicketType | null;
  dismissedBatter?: DismissedBatter | null;
}

/** Mutable aggregate state of an innings, mirroring the Innings model. */
export interface InningsState {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
}

/** Result of applying a delivery to an innings. */
export interface DeliveryOutcome {
  kind: DeliveryKind;
  battingRuns: number;
  /** Total extras on this delivery, including the wide/no-ball penalty. */
  extras: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: DismissedBatter | null;
  overNumber: number;
  deliveryNumber: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  state: InningsState;
}

export type MatchResult = 'CHASING_WON' | 'DEFENDING_WON' | 'TIE' | 'IN_PROGRESS';
