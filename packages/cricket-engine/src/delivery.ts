import {
  BALLS_PER_OVER,
  MAX_LEGAL_BALLS_PER_INNINGS,
  WICKETS_ALL_OUT,
  type DeliveryInput,
  type DeliveryOutcome,
  type InningsState,
  type WicketType,
} from '@krikbuzz/shared';
import { isLegalDelivery, scoreDelivery, validateDelivery } from './validation.js';

export interface ApplyDeliveryOptions {
  /** Maximum legal balls in the innings (defaults to a T20 innings). */
  maxLegalBalls?: number;
  /** Runs needed to win for the chasing side; ends the innings when reached. */
  target?: number | null;
}

/** Wicket types that do not count as a dismissal in the wicket column. */
const NON_COUNTING_WICKETS: WicketType[] = ['RETIRED_HURT'];

/**
 * Pure delivery transition. Validates the delivery, computes the new innings
 * state, over/delivery numbering and completion flags. No I/O — persistence
 * lives in the server.
 */
export function applyDelivery(
  state: InningsState,
  delivery: DeliveryInput,
  options: ApplyDeliveryOptions = {},
): DeliveryOutcome {
  validateDelivery(delivery);

  const maxLegalBalls = options.maxLegalBalls ?? MAX_LEGAL_BALLS_PER_INNINGS;
  const legal = isLegalDelivery(delivery);
  const { battingRuns, extras, totalRuns } = scoreDelivery(delivery);
  const wicketType = delivery.wicketType ?? null;
  const isWicket = wicketType !== null && !NON_COUNTING_WICKETS.includes(wicketType);

  const overNumber = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  const deliveryNumber = (state.legalBalls % BALLS_PER_OVER) + 1;

  const nextState: InningsState = {
    totalRuns: state.totalRuns + totalRuns,
    wickets: state.wickets + (isWicket ? 1 : 0),
    legalBalls: state.legalBalls + (legal ? 1 : 0),
  };

  const overCompleted = legal && nextState.legalBalls % BALLS_PER_OVER === 0;
  const reachedTarget = options.target != null && nextState.totalRuns >= options.target;
  const inningsCompleted =
    reachedTarget || nextState.wickets >= WICKETS_ALL_OUT || nextState.legalBalls >= maxLegalBalls;

  return {
    kind: delivery.kind,
    battingRuns,
    extras,
    totalRuns,
    isLegal: legal,
    isWicket,
    wicketType,
    dismissedBatter: wicketType ? (delivery.dismissedBatter ?? 'STRIKER') : null,
    overNumber,
    deliveryNumber,
    overCompleted,
    inningsCompleted,
    state: nextState,
  };
}
