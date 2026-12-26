import { describe, expect, it } from 'vitest';
import {
  DeliveryValidationError,
  applyDelivery,
  computeBallsRemaining,
  computeRequiredRunRate,
  computeRunRate,
  evaluateMatchResult,
  extraTypeFor,
  formatOvers,
  isInningsComplete,
  isLegalDelivery,
  rotateStrike,
  runsRun,
  scoreDelivery,
  shouldSwapStrike,
  targetFor,
  validateDelivery,
} from '../src/index.js';
import type { DeliveryInput, InningsState } from '@krikbuzz/shared';

const state = (overrides: Partial<InningsState> = {}): InningsState => ({
  totalRuns: 0,
  wickets: 0,
  legalBalls: 0,
  ...overrides,
});

const normal = (battingRuns: number, extra: Partial<DeliveryInput> = {}): DeliveryInput => ({
  kind: 'NORMAL',
  battingRuns,
  ...extra,
});

describe('cricket engine — legal deliveries', () => {
  it('counts a normal delivery as legal and advances the over', () => {
    const out = applyDelivery(state(), normal(4));
    expect(out.isLegal).toBe(true);
    expect(out.battingRuns).toBe(4);
    expect(out.extras).toBe(0);
    expect(out.totalRuns).toBe(4);
    expect(out.overNumber).toBe(1);
    expect(out.deliveryNumber).toBe(1);
    expect(out.state).toEqual({ totalRuns: 4, wickets: 0, legalBalls: 1 });
    expect(out.overCompleted).toBe(false);
  });

  it('handles a dot ball', () => {
    const out = applyDelivery(state(), normal(0));
    expect(out.totalRuns).toBe(0);
    expect(out.state.legalBalls).toBe(1);
  });

  it('supports 1, 2, 3, 4 and 6 run deliveries', () => {
    for (const runs of [1, 2, 3, 4, 6]) {
      const out = applyDelivery(state(), normal(runs));
      expect(out.totalRuns).toBe(runs);
      expect(out.battingRuns).toBe(runs);
      expect(out.state.totalRuns).toBe(runs);
      expect(out.state.legalBalls).toBe(1);
    }
  });
});

describe('cricket engine — extras', () => {
  it('treats a wide as 1 extra, 0 batter runs, 0 legal balls', () => {
    const out = applyDelivery(state({ totalRuns: 10, legalBalls: 3 }), {
      kind: 'WIDE',
      battingRuns: 0,
    });
    expect(out.isLegal).toBe(false);
    expect(out.battingRuns).toBe(0);
    expect(out.extras).toBe(1);
    expect(out.totalRuns).toBe(1);
    expect(out.state).toEqual({ totalRuns: 11, wickets: 0, legalBalls: 3 });
    expect(out.deliveryNumber).toBe(4);
  });

  it('adds runs run on a wide to the extras', () => {
    const out = applyDelivery(state(), { kind: 'WIDE', battingRuns: 0, extraRuns: 3 });
    expect(out.extras).toBe(4);
    expect(out.totalRuns).toBe(4);
    expect(out.state.legalBalls).toBe(0);
  });

  it('treats a no-ball with 2 off the bat as 3 runs and 0 legal balls', () => {
    const out = applyDelivery(state(), { kind: 'NO_BALL', battingRuns: 2 });
    expect(out.isLegal).toBe(false);
    expect(out.battingRuns).toBe(2);
    expect(out.extras).toBe(1);
    expect(out.totalRuns).toBe(3);
    expect(out.state.legalBalls).toBe(0);
  });

  it('adds byes off a no-ball to the no-ball penalty', () => {
    const out = applyDelivery(state(), { kind: 'NO_BALL', battingRuns: 0, extraRuns: 4 });
    expect(out.extras).toBe(5);
    expect(out.totalRuns).toBe(5);
    expect(out.isLegal).toBe(false);
  });

  it('counts byes as legal balls and extras only', () => {
    const out = applyDelivery(state(), { kind: 'BYE', battingRuns: 0, extraRuns: 1 });
    expect(out.isLegal).toBe(true);
    expect(out.battingRuns).toBe(0);
    expect(out.extras).toBe(1);
    expect(out.totalRuns).toBe(1);
    expect(out.state.legalBalls).toBe(1);
  });

  it('counts leg-byes as legal balls and extras only', () => {
    const out = applyDelivery(state(), { kind: 'LEG_BYE', battingRuns: 0, extraRuns: 4 });
    expect(out.isLegal).toBe(true);
    expect(out.extras).toBe(4);
    expect(out.totalRuns).toBe(4);
    expect(out.state.legalBalls).toBe(1);
  });

  it('maps each kind to the stored ExtraType', () => {
    expect(extraTypeFor({ kind: 'NORMAL', battingRuns: 1 })).toBeNull();
    expect(extraTypeFor({ kind: 'WIDE', battingRuns: 0 })).toBe('WIDE');
    expect(extraTypeFor({ kind: 'NO_BALL', battingRuns: 1 })).toBe('NO_BALL');
    expect(extraTypeFor({ kind: 'BYE', battingRuns: 0 })).toBe('BYE');
    expect(extraTypeFor({ kind: 'LEG_BYE', battingRuns: 0 })).toBe('LEG_BYE');
  });

  it('never double counts a delivery', () => {
    const out = applyDelivery(state(), { kind: 'NO_BALL', battingRuns: 2, extraRuns: 1 });
    expect(out.totalRuns).toBe(4);
    expect(out.state.totalRuns).toBe(4);
    expect(out.state.legalBalls).toBe(0);
  });

  it('classifies legal deliveries', () => {
    expect(isLegalDelivery(normal(0))).toBe(true);
    expect(isLegalDelivery({ kind: 'BYE', battingRuns: 0, extraRuns: 1 })).toBe(true);
    expect(isLegalDelivery({ kind: 'LEG_BYE', battingRuns: 0, extraRuns: 1 })).toBe(true);
    expect(isLegalDelivery({ kind: 'WIDE', battingRuns: 0 })).toBe(false);
    expect(isLegalDelivery({ kind: 'NO_BALL', battingRuns: 0 })).toBe(false);
  });
});

describe('cricket engine — wickets', () => {
  it('increments wickets and keeps a legal delivery for bowled', () => {
    const out = applyDelivery(
      state({ wickets: 2 }),
      normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }),
    );
    expect(out.isWicket).toBe(true);
    expect(out.wicketType).toBe('BOWLED');
    expect(out.state.wickets).toBe(3);
    expect(out.state.legalBalls).toBe(1);
    expect(out.totalRuns).toBe(0);
  });

  it('supports caught, lbw, run out, stumped and hit wicket', () => {
    for (const wicketType of ['CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET'] as const) {
      const out = applyDelivery(state(), normal(0, { wicketType, dismissedBatter: 'STRIKER' }));
      expect(out.isWicket).toBe(true);
      expect(out.state.wickets).toBe(1);
    }
  });

  it('allows a run out off a wide without counting a legal ball', () => {
    const out = applyDelivery(state(), {
      kind: 'WIDE',
      battingRuns: 0,
      wicketType: 'RUN_OUT',
      dismissedBatter: 'NON_STRIKER',
    });
    expect(out.isWicket).toBe(true);
    expect(out.state.wickets).toBe(1);
    expect(out.state.legalBalls).toBe(0);
    expect(out.dismissedBatter).toBe('NON_STRIKER');
  });

  it('allows a run out off a no-ball', () => {
    const out = applyDelivery(state(), {
      kind: 'NO_BALL',
      battingRuns: 1,
      wicketType: 'RUN_OUT',
      dismissedBatter: 'STRIKER',
    });
    expect(out.isWicket).toBe(true);
    expect(out.state.wickets).toBe(1);
    expect(out.state.legalBalls).toBe(0);
    expect(out.totalRuns).toBe(2);
  });

  it('does not count a retired hurt as a wicket', () => {
    const out = applyDelivery(
      state(),
      normal(0, { wicketType: 'RETIRED_HURT', dismissedBatter: 'STRIKER' }),
    );
    expect(out.isWicket).toBe(false);
    expect(out.state.wickets).toBe(0);
  });

  it('rejects invalid dismissals for a delivery type', () => {
    expect(() =>
      validateDelivery({
        kind: 'WIDE',
        battingRuns: 0,
        wicketType: 'BOWLED',
        dismissedBatter: 'STRIKER',
      }),
    ).toThrow(DeliveryValidationError);
    expect(() =>
      validateDelivery({
        kind: 'NO_BALL',
        battingRuns: 0,
        wicketType: 'BOWLED',
        dismissedBatter: 'STRIKER',
      }),
    ).toThrow(DeliveryValidationError);
    expect(() =>
      validateDelivery({
        kind: 'NO_BALL',
        battingRuns: 0,
        wicketType: 'CAUGHT',
        dismissedBatter: 'STRIKER',
      }),
    ).toThrow(DeliveryValidationError);
    expect(() =>
      validateDelivery({
        kind: 'BYE',
        battingRuns: 0,
        extraRuns: 1,
        wicketType: 'BOWLED',
        dismissedBatter: 'STRIKER',
      }),
    ).toThrow(DeliveryValidationError);
    expect(() =>
      validateDelivery({
        kind: 'LEG_BYE',
        battingRuns: 0,
        extraRuns: 1,
        wicketType: 'CAUGHT',
        dismissedBatter: 'STRIKER',
      }),
    ).toThrow(DeliveryValidationError);
    expect(() => validateDelivery(normal(0, { wicketType: 'BOWLED' }))).toThrow(
      DeliveryValidationError,
    );
    expect(() => validateDelivery(normal(0, { dismissedBatter: 'STRIKER' }))).toThrow(
      DeliveryValidationError,
    );
  });

  it('rejects impossible run combinations', () => {
    expect(() => validateDelivery({ kind: 'WIDE', battingRuns: 1 })).toThrow(
      DeliveryValidationError,
    );
    expect(() => validateDelivery({ kind: 'BYE', battingRuns: 1, extraRuns: 1 })).toThrow(
      DeliveryValidationError,
    );
    expect(() => validateDelivery({ kind: 'BYE', battingRuns: 0, extraRuns: 0 })).toThrow(
      DeliveryValidationError,
    );
    expect(() => validateDelivery(normal(2, { extraRuns: 1 }))).toThrow(DeliveryValidationError);
    expect(() => validateDelivery(normal(7))).toThrow(DeliveryValidationError);
    expect(() => validateDelivery(normal(-1))).toThrow(DeliveryValidationError);
    expect(() => validateDelivery(normal(1.5))).toThrow(DeliveryValidationError);
  });
});

describe('cricket engine — over and innings completion', () => {
  it('completes an over on the sixth legal ball and starts the next over', () => {
    const out = applyDelivery(state({ legalBalls: 5 }), normal(1));
    expect(out.overCompleted).toBe(true);
    expect(out.state.legalBalls).toBe(6);
    expect(formatOvers(out.state.legalBalls)).toBe('1.0');

    const next = applyDelivery(out.state, normal(0));
    expect(next.overNumber).toBe(2);
    expect(next.deliveryNumber).toBe(1);
    expect(next.overCompleted).toBe(false);
  });

  it('does not complete an over on a wide or no-ball at ball 6', () => {
    expect(
      applyDelivery(state({ legalBalls: 5 }), { kind: 'WIDE', battingRuns: 0 }).overCompleted,
    ).toBe(false);
    expect(
      applyDelivery(state({ legalBalls: 5 }), { kind: 'NO_BALL', battingRuns: 0 }).overCompleted,
    ).toBe(false);
  });

  it('completes the innings at ten wickets', () => {
    const out = applyDelivery(
      state({ wickets: 9 }),
      normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }),
    );
    expect(out.state.wickets).toBe(10);
    expect(out.inningsCompleted).toBe(true);
  });

  it('completes the innings at twenty overs', () => {
    const out = applyDelivery(state({ legalBalls: 119 }), normal(1));
    expect(out.inningsCompleted).toBe(true);
    expect(formatOvers(out.state.legalBalls)).toBe('20.0');
  });

  it('completes the innings when the target is reached', () => {
    const out = applyDelivery(state({ totalRuns: 48 }), normal(6), { target: 50 });
    expect(out.state.totalRuns).toBe(54);
    expect(out.inningsCompleted).toBe(true);
  });

  it('does not complete the innings before the target is reached', () => {
    const out = applyDelivery(state({ totalRuns: 40 }), normal(4), { target: 50 });
    expect(out.inningsCompleted).toBe(false);
  });

  it('reports innings completeness independently', () => {
    expect(isInningsComplete(10, 20, 120)).toBe(true);
    expect(isInningsComplete(9, 120, 120)).toBe(true);
    expect(isInningsComplete(3, 30, 120)).toBe(false);
  });
});

describe('cricket engine — strike rotation', () => {
  it('swaps strike on odd runs and keeps it on even runs', () => {
    const odd = applyDelivery(state(), normal(1));
    expect(shouldSwapStrike(normal(1), odd)).toBe(true);
    const even = applyDelivery(state(), normal(2));
    expect(shouldSwapStrike(normal(2), even)).toBe(false);
  });

  it('swaps strike on a single bye and on a single wide run', () => {
    const bye = applyDelivery(state(), { kind: 'BYE', battingRuns: 0, extraRuns: 1 });
    expect(shouldSwapStrike({ kind: 'BYE', battingRuns: 0, extraRuns: 1 }, bye)).toBe(true);
    const wide = applyDelivery(state(), { kind: 'WIDE', battingRuns: 0, extraRuns: 1 });
    expect(shouldSwapStrike({ kind: 'WIDE', battingRuns: 0, extraRuns: 1 }, wide)).toBe(true);
  });

  it('swaps strike at the end of an over after even runs, but not after odd runs', () => {
    const endEven = applyDelivery(state({ legalBalls: 5 }), normal(2));
    expect(shouldSwapStrike(normal(2), endEven)).toBe(true);
    const endOdd = applyDelivery(state({ legalBalls: 5 }), normal(1));
    expect(shouldSwapStrike(normal(1), endOdd)).toBe(false);
  });

  it('rotates striker and non-striker on odd runs', () => {
    const out = applyDelivery(state(), normal(1));
    const rot = rotateStrike({ strikerId: 'A', nonStrikerId: 'B' }, normal(1), out);
    expect(rot).toEqual({ strikerId: 'B', nonStrikerId: 'A', swapped: true });
  });

  it('brings in a replacement batter at the dismissed end', () => {
    const out = applyDelivery(
      state(),
      normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }),
    );
    const rot = rotateStrike(
      { strikerId: 'A', nonStrikerId: 'B', incomingBatterId: 'C' },
      normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }),
      out,
    );
    expect(rot.strikerId).toBe('C');
    expect(rot.nonStrikerId).toBe('B');
    expect(rot.swapped).toBe(false);
  });

  it('swaps ends when a wicket falls on the last ball of an over', () => {
    const delivery = normal(0, { wicketType: 'CAUGHT', dismissedBatter: 'STRIKER' });
    const out = applyDelivery(state({ legalBalls: 5 }), delivery);
    const rot = rotateStrike(
      { strikerId: 'A', nonStrikerId: 'B', incomingBatterId: 'C' },
      delivery,
      out,
    );
    // C takes the striker's end, then the over ends so ends swap.
    expect(rot.strikerId).toBe('B');
    expect(rot.nonStrikerId).toBe('C');
    expect(rot.swapped).toBe(true);
  });
});

describe('cricket engine — scoreboard math', () => {
  it('formats overs in cricket notation, never decimal division', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(4)).toBe('0.4');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(7)).toBe('1.1');
    expect(formatOvers(13)).toBe('2.1');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('computes run rate safely', () => {
    expect(computeRunRate(60, 36)).toBe(10);
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(1, 1)).toBe(6);
    expect(computeRunRate(100, 60)).toBe(10);
    expect(computeRunRate(73, 42)).toBe(10.43);
  });

  it('computes required run rate and remaining balls', () => {
    expect(computeRequiredRunRate(30, 18)).toBe(10);
    expect(computeRequiredRunRate(10, 0)).toBeNull();
    expect(computeRequiredRunRate(0, 12)).toBe(0);
    expect(computeBallsRemaining(30, 120)).toBe(90);
    expect(computeBallsRemaining(120, 120)).toBe(0);
    expect(computeBallsRemaining(130, 120)).toBe(0);
  });

  it('computes targets and results', () => {
    expect(targetFor(180)).toBe(181);
    expect(
      evaluateMatchResult({
        firstInningsRuns: 180,
        secondInningsRuns: 181,
        secondInningsWickets: 4,
        secondInningsLegalBalls: 100,
        maxLegalBalls: 120,
      }),
    ).toBe('CHASING_WON');
    expect(
      evaluateMatchResult({
        firstInningsRuns: 180,
        secondInningsRuns: 170,
        secondInningsWickets: 10,
        secondInningsLegalBalls: 110,
        maxLegalBalls: 120,
      }),
    ).toBe('DEFENDING_WON');
    expect(
      evaluateMatchResult({
        firstInningsRuns: 180,
        secondInningsRuns: 180,
        secondInningsWickets: 10,
        secondInningsLegalBalls: 120,
        maxLegalBalls: 120,
      }),
    ).toBe('TIE');
    expect(
      evaluateMatchResult({
        firstInningsRuns: 180,
        secondInningsRuns: 100,
        secondInningsWickets: 3,
        secondInningsLegalBalls: 60,
        maxLegalBalls: 120,
      }),
    ).toBe('IN_PROGRESS');
    // Chasing side reaching the target ends the innings immediately.
    expect(
      evaluateMatchResult({
        firstInningsRuns: 180,
        secondInningsRuns: 180,
        secondInningsWickets: 5,
        secondInningsLegalBalls: 110,
        maxLegalBalls: 120,
      }),
    ).toBe('IN_PROGRESS');
  });

  it('exposes runsRun and scoreDelivery independently', () => {
    expect(runsRun({ kind: 'WIDE', battingRuns: 0, extraRuns: 2 })).toBe(2);
    expect(runsRun({ kind: 'BYE', battingRuns: 0, extraRuns: 1 })).toBe(1);
    expect(runsRun(normal(3))).toBe(3);
    expect(scoreDelivery({ kind: 'WIDE', battingRuns: 0, extraRuns: 2 })).toEqual({
      battingRuns: 0,
      extras: 3,
      totalRuns: 3,
    });
    expect(scoreDelivery({ kind: 'NO_BALL', battingRuns: 2 })).toEqual({
      battingRuns: 2,
      extras: 1,
      totalRuns: 3,
    });
  });
});
