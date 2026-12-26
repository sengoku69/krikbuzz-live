import { randomInt } from 'node:crypto';
import type { DeliveryInput, DismissedBatter, WicketType } from '@krikbuzz/shared';

/**
 * Deterministic, reproducible delivery generator for the demo match.
 *
 * A mulberry32 PRNG seeded from a 32-bit seed drives a small weighted table of
 * cricket outcomes. Given the same seed and call count the generator produces
 * exactly the same sequence of deliveries, which makes simulator behaviour
 * testable. The live simulator seeds each ball from a random 32-bit value so
 * restarts do not replay the same script.
 */
export type Rng = () => number;

/** Mulberry32 — small, fast, well-distributed 32-bit PRNG. Returns [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type OutcomeKind = 'NORMAL' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

interface OutcomeSpec {
  weight: number;
  kind: OutcomeKind;
  battingRuns: number;
  extraRuns: number;
}

/**
 * Weighted outcome table. Roughly: 42% dots, 28% singles, 11% twos,
 * 1.5% threes, 11% fours, 5% sixes, plus ~8% extras.
 */
const OUTCOMES: readonly OutcomeSpec[] = [
  { weight: 42, kind: 'NORMAL', battingRuns: 0, extraRuns: 0 },
  { weight: 28, kind: 'NORMAL', battingRuns: 1, extraRuns: 0 },
  { weight: 11, kind: 'NORMAL', battingRuns: 2, extraRuns: 0 },
  { weight: 1.5, kind: 'NORMAL', battingRuns: 3, extraRuns: 0 },
  { weight: 11, kind: 'NORMAL', battingRuns: 4, extraRuns: 0 },
  { weight: 5, kind: 'NORMAL', battingRuns: 6, extraRuns: 0 },
  { weight: 4, kind: 'WIDE', battingRuns: 0, extraRuns: 0 },
  { weight: 0.7, kind: 'WIDE', battingRuns: 0, extraRuns: 1 },
  { weight: 2, kind: 'NO_BALL', battingRuns: 1, extraRuns: 0 },
  { weight: 1.2, kind: 'NO_BALL', battingRuns: 0, extraRuns: 0 },
  { weight: 1, kind: 'BYE', battingRuns: 0, extraRuns: 1 },
  { weight: 1.5, kind: 'LEG_BYE', battingRuns: 0, extraRuns: 1 },
  { weight: 0.3, kind: 'LEG_BYE', battingRuns: 0, extraRuns: 2 },
] as const;

/** Probability that a delivery is a wicket (about 1 in 20). */
export const WICKET_PROBABILITY = 0.05;

const WICKET_TABLE: readonly { weight: number; type: WicketType }[] = [
  { weight: 28, type: 'BOWLED' },
  { weight: 34, type: 'CAUGHT' },
  { weight: 16, type: 'LBW' },
  { weight: 8, type: 'RUN_OUT' },
  { weight: 8, type: 'STUMPED' },
  { weight: 6, type: 'HIT_WICKET' },
] as const;

export interface GenerateOptions {
  /** Called with the dismissed batter's end so the caller can pick a replacement. */
  chooseDismissed?: (kind: OutcomeKind) => DismissedBatter;
}

function pickWeighted<T extends { weight: number }>(items: readonly T[], rng: Rng): T {
  let roll = rng() * items.reduce((sum, item) => sum + item.weight, 0);
  for (const item of items) {
    roll -= item.weight;
    if (roll < 0) return item;
  }
  return items[items.length - 1]!;
}

/** Generates one valid delivery from the seeded RNG. */
export function generateDelivery(rng: Rng, options: GenerateOptions = {}): DeliveryInput {
  const outcome = pickWeighted(OUTCOMES, rng);

  if (rng() < WICKET_PROBABILITY) {
    const wicketType = pickWeighted(WICKET_TABLE, rng).type;

    // Wickets impossible for this delivery kind are downgraded to a legal event.
    if (outcome.kind === 'WIDE' && wicketType !== 'RUN_OUT') {
      return {
        kind: 'NORMAL',
        battingRuns: outcome.battingRuns,
        wicketType: 'RUN_OUT',
        dismissedBatter: options.chooseDismissed?.('NORMAL') ?? 'STRIKER',
      };
    }
    if (outcome.kind === 'NO_BALL' && wicketType !== 'RUN_OUT') {
      return {
        kind: 'NORMAL',
        battingRuns: outcome.battingRuns,
        wicketType: 'RUN_OUT',
        dismissedBatter: options.chooseDismissed?.('NORMAL') ?? 'STRIKER',
      };
    }
    if ((outcome.kind === 'BYE' || outcome.kind === 'LEG_BYE') && wicketType !== 'RUN_OUT') {
      return {
        kind: 'NORMAL',
        battingRuns: 0,
        wicketType: 'RUN_OUT',
        dismissedBatter: options.chooseDismissed?.('NORMAL') ?? 'STRIKER',
      };
    }

    // Wicket with runs off the bat is only possible on a run out (strike rotation handles it).
    if (wicketType === 'RUN_OUT') {
      const dismissed = options.chooseDismissed?.(outcome.kind) ?? 'STRIKER';
      return {
        kind: outcome.kind,
        battingRuns:
          outcome.kind === 'WIDE' || outcome.kind === 'BYE' || outcome.kind === 'LEG_BYE'
            ? 0
            : Math.min(outcome.battingRuns, 2),
        ...(outcome.extraRuns ? { extraRuns: outcome.extraRuns } : {}),
        wicketType,
        dismissedBatter: dismissed,
      };
    }

    return {
      kind: 'NORMAL',
      battingRuns: 0,
      wicketType,
      dismissedBatter: 'STRIKER',
    };
  }

  return {
    kind: outcome.kind,
    battingRuns: outcome.battingRuns,
    ...(outcome.extraRuns ? { extraRuns: outcome.extraRuns } : {}),
  };
}

/** A fresh cryptographically-random 32-bit seed for each live simulated ball. */
export function randomSeed(): number {
  return randomInt(0, 0xffffffff);
}
