import type { DeliveryInput, DeliveryOutcome, DismissedBatter } from '@krikbuzz/shared';
import { runsRun } from './validation.js';

/**
 * Whether the striker and non-striker swap ends after a delivery.
 * Odd runs swap; at the end of an over the batters also change ends. When both
 * happen they cancel out.
 */
export function shouldSwapStrike(delivery: DeliveryInput, outcome: DeliveryOutcome): boolean {
  const oddRuns = runsRun(delivery) % 2 === 1;
  return oddRuns !== outcome.overCompleted;
}

export interface StrikeRotationInput {
  strikerId: string | null;
  nonStrikerId: string | null;
  /** Player replacing a dismissed batter (or null if no wicket / no replacement). */
  incomingBatterId?: string | null;
}

export interface StrikeRotation {
  strikerId: string | null;
  nonStrikerId: string | null;
  /** True when the striker and non-striker exchanged ends. */
  swapped: boolean;
}

/**
 * Works out who is on strike after a delivery.
 *
 * Order of operations in cricket: the new batter takes the dismissed batter's
 * end, runs are credited, and at the end of an over the ends swap.
 */
export function rotateStrike(
  input: StrikeRotationInput,
  delivery: DeliveryInput,
  outcome: DeliveryOutcome,
): StrikeRotation {
  let strikerId = input.strikerId;
  let nonStrikerId = input.nonStrikerId;

  if (outcome.isWicket && input.incomingBatterId) {
    const dismissed: DismissedBatter = outcome.dismissedBatter ?? 'STRIKER';
    if (dismissed === 'STRIKER') strikerId = input.incomingBatterId;
    else nonStrikerId = input.incomingBatterId;
  }

  const swapped = shouldSwapStrike(delivery, outcome);
  if (swapped) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }
  return { strikerId, nonStrikerId, swapped };
}
