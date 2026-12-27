import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryInput, PredictionBucket, WirePredictionBucket } from '@krikbuzz/shared';
import { configureTestEnv, createTestPrisma, resetDatabase } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import {
  processDelivery,
  startMatchIfNeeded,
} from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';
import { submitPrediction } from '../../apps/server/src/modules/predictions/predictions.service.js';
import {
  reconcilePendingPredictions,
  scoreOverPredictions,
} from '../../apps/server/src/modules/predictions/scoring.service.js';
import { getLeaderboard } from '../../apps/server/src/modules/leaderboard/leaderboard.service.js';

let prisma: PrismaClient;
let counter = 0;

beforeAll(() => {
  configureTestEnv();
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const normal = (battingRuns: number, extra: Partial<DeliveryInput> = {}): DeliveryInput => ({
  kind: 'NORMAL',
  battingRuns,
  ...extra,
});

const deliver = (delivery: DeliveryInput) => processDelivery(prisma, { matchId: 'demo', delivery });

const wicket = () => normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' });

async function startMatch(): Promise<void> {
  await startMatchIfNeeded(prisma, 'demo');
}

async function createFan(name?: string): Promise<string> {
  counter += 1;
  const user = await prisma.user.create({
    data: {
      name: name ?? `Fan ${counter}`,
      email: `fan-int-${counter}@example.com`,
      passwordHash: 'x',
      role: 'FAN',
    },
    select: { id: true },
  });
  return user.id;
}

function predict(
  userId: string,
  innings: number,
  over: number,
  bucket: WirePredictionBucket,
): Promise<Awaited<ReturnType<typeof submitPrediction>>> {
  return submitPrediction(userId, 'demo', { innings, over, bucket });
}

async function bowl(runs: number[]): Promise<void> {
  for (const r of runs) await deliver(normal(r));
}

/** 10 wickets in back-to-back balls ends an innings (10 legal balls: 1.4 overs). */
async function bowlInningsOut(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await deliver(wicket());
}

describe('prediction database constraints', () => {
  it('enforces one prediction per user per innings per over', async () => {
    await startMatch();
    const user = await createFan();
    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    const base = {
      matchId: 'demo',
      inningsId: innings.id,
      userId: user,
      inningsNumber: 1,
      bucket: 'SIX_TO_TEN' as const,
    };
    await prisma.prediction.create({ data: { ...base, overNumber: 3 } });
    await expect(prisma.prediction.create({ data: { ...base, overNumber: 3 } })).rejects.toThrow();

    // Different over / different user are allowed.
    await expect(
      prisma.prediction.create({ data: { ...base, overNumber: 4 } }),
    ).resolves.toBeTruthy();
    const other = await createFan();
    await expect(
      prisma.prediction.create({ data: { ...base, userId: other, overNumber: 3 } }),
    ).resolves.toBeTruthy();
  });

  it('allows the same over number in a different innings and in a new match cycle', async () => {
    await startMatch();
    const user = await createFan();
    await predict(user, 1, 1, '0-5');

    // End innings 1 → innings 2 starts (same cycle, same over number 1).
    await bowlInningsOut();
    const innings2 = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 1, inningsNumber: 2 },
    });
    await expect(predict(user, 2, 1, '0-5')).resolves.toBeTruthy();

    // End innings 2 → cycle 2 begins with its own innings 1 over 1.
    await bowlInningsOut();
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.cycleNumber).toBe(2);
    const cycle2Innings = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 2, inningsNumber: 1 },
    });
    expect(cycle2Innings.id).not.toBe(innings2.id);
    await expect(predict(user, 1, 1, '6-10')).resolves.toBeTruthy();

    const rows = await prisma.prediction.findMany({
      where: { userId: user },
      orderBy: { submittedAt: 'asc' },
    });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.inningsId)).size).toBe(3);
    expect(rows[0]!.inningsId).toBeTruthy();
    expect(rows[2]!.inningsId).toBe(cycle2Innings.id);
  });
});

describe('automatic prediction scoring', () => {
  it('awards 10 / 3 / 0 points for exact, adjacent and non-adjacent buckets when the over completes', async () => {
    await startMatch();
    const users = await Promise.all(Array.from({ length: 9 }, () => createFan()));

    // Over 1 → 3 runs (0-5): 0-5=10, 6-10=3, 11+=0
    await predict(users[0]!, 1, 1, '0-5');
    await predict(users[1]!, 1, 1, '6-10');
    await predict(users[2]!, 1, 1, '11+');
    // Bowl over 1: 1+1+1+0+0+0 = 3 runs.
    await bowl([1, 1, 1, 0, 0]);
    // Still in progress after 5 legal balls: all predictions PENDING.
    const midOver = await prisma.prediction.findMany({
      where: { userId: { in: [users[0]!, users[1]!, users[2]!] } },
    });
    expect(midOver.every((p) => p.status === 'PENDING' && p.points === 0)).toBe(true);

    await deliver(normal(0)); // 6th legal ball completes over 1 → scored
    const over1 = await prisma.prediction.findMany({
      where: { userId: { in: [users[0]!, users[1]!, users[2]!] } },
    });
    const byUser = new Map(over1.map((p) => [p.userId, p]));
    expect(byUser.get(users[0]!)!.points).toBe(10);
    expect(byUser.get(users[1]!)!.points).toBe(3);
    expect(byUser.get(users[2]!)!.points).toBe(0);
    for (const row of over1) {
      expect(row.status).toBe('SCORED');
      expect(row.actualRuns).toBe(3);
      expect(row.actualBucket).toBe('ZERO_TO_FIVE');
      expect(row.scoredAt).toBeTruthy();
    }

    // Over 2 predictions are now open (next unstarted over = 2).
    await predict(users[3]!, 1, 2, '0-5');
    await predict(users[4]!, 1, 2, '6-10');
    await predict(users[5]!, 1, 2, '11+');
    await bowl([4, 0, 2, 1, 1, 0]); // 8 runs → 6-10
    const over2 = await prisma.prediction.findMany({
      where: { userId: { in: [users[3]!, users[4]!, users[5]!] } },
    });
    const map2 = new Map(over2.map((p) => [p.userId, p]));
    expect(map2.get(users[3]!)!.points).toBe(3);
    expect(map2.get(users[4]!)!.points).toBe(10);
    expect(map2.get(users[5]!)!.points).toBe(3);
    for (const row of over2) {
      expect(row.actualRuns).toBe(8);
      expect(row.actualBucket).toBe('SIX_TO_TEN');
    }

    // Over 3 predictions → 14 runs (11+): 0-5=0, 6-10=3, 11+=10
    await predict(users[6]!, 1, 3, '0-5');
    await predict(users[7]!, 1, 3, '6-10');
    await predict(users[8]!, 1, 3, '11+');
    await bowl([6, 1, 4, 2, 1, 0]); // 14 runs → 11+
    const over3 = await prisma.prediction.findMany({
      where: { userId: { in: [users[6]!, users[7]!, users[8]!] } },
    });
    const map3 = new Map(over3.map((p) => [p.userId, p]));
    expect(map3.get(users[6]!)!.points).toBe(0);
    expect(map3.get(users[7]!)!.points).toBe(3);
    expect(map3.get(users[8]!)!.points).toBe(10);
    for (const row of over3) {
      expect(row.actualRuns).toBe(14);
      expect(row.actualBucket).toBe('ELEVEN_PLUS');
    }
  });

  it('includes wides, no-balls, byes and leg-byes in the actual over runs', async () => {
    await startMatch();
    const u05 = await createFan();
    const u610 = await createFan();
    const u11 = await createFan();
    await predict(u05, 1, 1, '0-5');
    await predict(u610, 1, 1, '6-10');
    await predict(u11, 1, 1, '11+');

    // 8 deliveries: 2 (wide+1), 3 (no-ball + 2 off bat), 1 bye, 1 leg bye, 4, 1, 0, 0 = 12 runs.
    await deliver({ kind: 'WIDE', battingRuns: 0, extraRuns: 1 }); // 2 runs, legal 0
    await deliver({ kind: 'NO_BALL', battingRuns: 2 }); // 3 runs, legal 0
    await deliver({ kind: 'BYE', battingRuns: 0, extraRuns: 1 }); // 1 run, legal 1
    await deliver({ kind: 'LEG_BYE', battingRuns: 0, extraRuns: 1 }); // 1 run, legal 2
    await deliver(normal(4)); // 4 runs, legal 3
    await deliver(normal(1)); // 1 run, legal 4
    await deliver(normal(0)); // 0 runs, legal 5
    // Still pending after 5 legal balls.
    expect((await prisma.prediction.findFirstOrThrow({ where: { userId: u05 } })).status).toBe(
      'PENDING',
    );

    await deliver(normal(0)); // 6th legal ball completes over 1
    const rows = await prisma.prediction.findMany({
      where: { userId: { in: [u05, u610, u11] } },
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.status).toBe('SCORED');
      expect(row.actualRuns).toBe(12);
      expect(row.actualBucket).toBe('ELEVEN_PLUS');
    }
    const points = new Map(rows.map((r) => [r.userId, r.points]));
    expect(points.get(u05)).toBe(0);
    expect(points.get(u610)).toBe(3);
    expect(points.get(u11)).toBe(10);
  });

  it('locks predictions when a wide or no-ball is the first delivery of an over', async () => {
    await startMatch();
    await bowl([0, 0, 0, 0, 0, 0]); // over 1 complete
    const u1 = await createFan();
    const u2 = await createFan();
    const u3 = await createFan();
    const u4 = await createFan();

    // Over 2 has not started yet → predicting over 2 is allowed.
    await predict(u1, 1, 2, '0-5');

    // A wide starts over 2 (legalBalls stays 6, but overNumber = 2).
    const wide = await deliver({ kind: 'WIDE', battingRuns: 0 });
    expect(wide.overNumber).toBe(2);
    expect(wide.isLegal).toBe(false);

    await expect(predict(u2, 1, 2, '0-5')).rejects.toMatchObject({ code: 'PREDICTION_LOCKED' });
    // Next unstarted over is now 3.
    await predict(u2, 1, 3, '0-5');

    // Finish over 2 with 6 legal dots → over 2 completes; over 3 next.
    await bowl([0, 0, 0, 0, 0, 0]);

    // A no-ball starts over 3.
    const noBall = await deliver({ kind: 'NO_BALL', battingRuns: 0 });
    expect(noBall.overNumber).toBe(3);
    await expect(predict(u3, 1, 3, '0-5')).rejects.toMatchObject({ code: 'PREDICTION_LOCKED' });
    await predict(u3, 1, 4, '0-5');

    // Sanity: u4 can predict the next unstarted over (4).
    await predict(u4, 1, 4, '6-10');
    expect(await prisma.prediction.count({ where: { overNumber: 2 } })).toBe(1);
  });

  it('scores a partial final over when the innings ends early and voids later predictions', async () => {
    await startMatch();
    const uA = await createFan();
    const uB = await createFan();
    const uC = await createFan();

    // Over 1: 6 dots (complete).
    await bowl([0, 0, 0, 0, 0, 0]);
    await predict(uA, 1, 2, '0-5'); // over 2

    // Over 2: six wickets (all 6 legal balls) → over 2 completes with 0 runs and 6 wickets.
    await deliver(wicket()); // over 2 ball 1
    await predict(uB, 1, 3, '0-5'); // over 3 (next unstarted while over 2 is in progress)
    for (let i = 0; i < 5; i += 1) await deliver(wicket());

    // Over 3: 2 runs, then 4 wickets → 10 wickets on the 5th legal ball (innings ends mid-over).
    await deliver(normal(2));
    await predict(uC, 1, 4, '11+'); // over 4 will never be bowled
    for (let i = 0; i < 4; i += 1) await deliver(wicket());

    const rows = await prisma.prediction.findMany({
      where: { userId: { in: [uA, uB, uC] } },
    });
    const map = new Map(rows.map((r) => [r.userId, r]));
    // Over 2 total = 0 runs → 0-5 exact.
    expect(map.get(uA)).toMatchObject({
      status: 'SCORED',
      actualRuns: 0,
      actualBucket: 'ZERO_TO_FIVE',
      points: 10,
    });
    // Over 3 (partial: 5 legal balls) total = 2 runs → 0-5 exact.
    expect(map.get(uB)).toMatchObject({
      status: 'SCORED',
      actualRuns: 2,
      actualBucket: 'ZERO_TO_FIVE',
      points: 10,
    });
    // Over 4 never started → VOID, no points.
    expect(map.get(uC)).toMatchObject({ status: 'VOID', points: 0, actualRuns: null });
    expect(map.get(uC)!.scoredAt).toBeTruthy();

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentInnings).toBe(2);
  });

  it('scores the final over when the innings reaches the 20-over limit', async () => {
    await startMatch();
    const user = await createFan();

    // 19 overs of dot balls = 114 legal balls.
    for (let i = 0; i < 114; i += 1) await deliver(normal(0));
    const innings = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', inningsNumber: 1 },
    });
    expect(innings.legalBalls).toBe(114);

    await predict(user, 1, 20, '0-5');
    await bowl([0, 0, 0, 0, 0, 0]); // 6 legal balls → over 20 complete AND innings complete

    const row = await prisma.prediction.findFirstOrThrow({ where: { userId: user } });
    expect(row).toMatchObject({
      status: 'SCORED',
      actualRuns: 0,
      actualBucket: 'ZERO_TO_FIVE',
      points: 10,
    });
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentInnings).toBe(2);
  });

  it('keeps historical scores and earlier-cycle predictions intact across cycle rollover', async () => {
    await startMatch();
    const user = await createFan();
    await predict(user, 1, 1, '0-5'); // cycle 1, innings 1, over 1

    await bowlInningsOut(); // innings 1 ends (10 wickets); over 1 scored with 0 runs → 10 pts
    await predict(user, 2, 1, '0-5'); // cycle 1, innings 2, over 1
    await bowlInningsOut(); // cycle 1 ends; new cycle 2 begins (innings 1 over 1 open)

    await predict(user, 1, 1, '6-10'); // cycle 2, innings 1, over 1

    const rows = await prisma.prediction.findMany({
      where: { userId: user },
      orderBy: { submittedAt: 'asc' },
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ status: 'SCORED', points: 10, actualRuns: 0 });
    expect(rows[1]).toMatchObject({ status: 'SCORED', points: 10, actualRuns: 0 });
    expect(rows[2]).toMatchObject({ status: 'PENDING', points: 0 });

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.cycleNumber).toBe(2);
    const cycle2 = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 2 },
    });
    expect(rows[2]!.inningsId).toBe(cycle2.id);
  });
});

describe('idempotent scoring and reconciliation', () => {
  it('never awards points twice when scoring runs repeatedly', async () => {
    await startMatch();
    const user = await createFan();
    await predict(user, 1, 1, '6-10');
    await bowl([4, 2, 1, 1, 0, 0]); // 8 runs → 10 points

    const before = await prisma.prediction.findFirstOrThrow({ where: { userId: user } });
    expect(before).toMatchObject({ status: 'SCORED', points: 10, actualRuns: 8 });

    const firstReconcile = await reconcilePendingPredictions(prisma);
    expect(firstReconcile).toEqual({ scored: 0, voided: 0 });

    const rescored = await prisma.$transaction((tx) =>
      scoreOverPredictions(tx, before.inningsId!, 1, new Date()),
    );
    expect(rescored).toBe(0);
    const after = await prisma.prediction.findFirstOrThrow({ where: { userId: user } });
    expect(after.points).toBe(10);
    expect(after.scoredAt?.toISOString()).toBe(before.scoredAt?.toISOString());
  });

  it('reconciles a stray pending prediction on a completed over exactly once', async () => {
    await startMatch();
    await bowl([4, 2, 1, 1, 0, 0]); // over 1 completed with 8 runs, no predictions yet
    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    const user = await createFan();
    const stray = await prisma.prediction.create({
      data: {
        matchId: 'demo',
        inningsId: innings.id,
        userId: user,
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'SIX_TO_TEN',
        status: 'PENDING',
      },
    });

    const first = await reconcilePendingPredictions(prisma);
    expect(first).toEqual({ scored: 1, voided: 0 });
    const scoredRow = await prisma.prediction.findUniqueOrThrow({ where: { id: stray.id } });
    expect(scoredRow).toMatchObject({
      status: 'SCORED',
      points: 10,
      actualRuns: 8,
      actualBucket: 'SIX_TO_TEN',
    });
    expect(scoredRow.scoredAt).toBeTruthy();

    const second = await reconcilePendingPredictions(prisma);
    expect(second).toEqual({ scored: 0, voided: 0 });
    const after = await prisma.prediction.findUniqueOrThrow({ where: { id: stray.id } });
    expect(after.points).toBe(10);
  });

  it('reconciles pending predictions for an in-progress innings whose over has completed', async () => {
    await startMatch();
    await bowl([0, 0, 0, 0, 0, 0]); // over 1 completed, 0 runs
    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    const user = await createFan();
    await prisma.prediction.create({
      data: {
        matchId: 'demo',
        inningsId: innings.id,
        userId: user,
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'ELEVEN_PLUS',
        status: 'PENDING',
      },
    });
    const result = await reconcilePendingPredictions(prisma);
    expect(result).toEqual({ scored: 1, voided: 0 });
    const row = await prisma.prediction.findFirstOrThrow({ where: { userId: user } });
    expect(row).toMatchObject({
      status: 'SCORED',
      points: 0,
      actualRuns: 0,
      actualBucket: 'ZERO_TO_FIVE',
    });
  });

  it('voids pending predictions for overs beyond the end of a completed innings during reconciliation', async () => {
    await startMatch();
    await bowlInningsOut(); // innings 1 complete at over 2 (4 legal balls)
    const innings1 = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 1, inningsNumber: 1 },
    });
    const user = await createFan();
    const stray = await prisma.prediction.create({
      data: {
        matchId: 'demo',
        inningsId: innings1.id,
        userId: user,
        inningsNumber: 1,
        overNumber: 5,
        bucket: 'ZERO_TO_FIVE',
        status: 'PENDING',
      },
    });
    const result = await reconcilePendingPredictions(prisma);
    expect(result).toEqual({ scored: 0, voided: 1 });
    const row = await prisma.prediction.findUniqueOrThrow({ where: { id: stray.id } });
    expect(row).toMatchObject({ status: 'VOID', points: 0, actualRuns: null });
  });

  it('does not score a pending prediction for an over still in progress', async () => {
    await startMatch();
    await bowl([1, 1, 1]); // 3 legal balls bowled in over 1
    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    const user = await createFan();
    const pending = await prisma.prediction.create({
      data: {
        matchId: 'demo',
        inningsId: innings.id,
        userId: user,
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'ZERO_TO_FIVE',
        status: 'PENDING',
      },
    });
    const result = await reconcilePendingPredictions(prisma);
    expect(result).toEqual({ scored: 0, voided: 0 });
    const row = await prisma.prediction.findUniqueOrThrow({ where: { id: pending.id } });
    expect(row.status).toBe('PENDING');
  });
});

describe('prediction concurrency and locking', () => {
  it('allows exactly one of several concurrent duplicate submissions', async () => {
    await startMatch();
    const user = await createFan();

    const results = await Promise.allSettled([
      predict(user, 1, 1, '0-5'),
      predict(user, 1, 1, '0-5'),
      predict(user, 1, 1, '0-5'),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ status: 409, code: 'PREDICTION_ALREADY_EXISTS' });
    }
    expect(await prisma.prediction.count({ where: { userId: user } })).toBe(1);
  });

  it('serialises a prediction submitted concurrently with the first ball of its target over', async () => {
    await startMatch();
    await bowl([0, 0, 0, 0, 0, 0]); // over 1 complete → next unstarted over is 2
    const users = await Promise.all(Array.from({ length: 8 }, () => createFan()));

    // Race: eight fans submit for over 2 while the first ball of over 2 is delivered.
    const submissions = users.map((u) => predict(u, 1, 2, '0-5'));
    const firstBall = deliver(normal(1)); // overNumber 2 starts the over
    const outcomes = await Promise.allSettled([...submissions, firstBall]);

    expect(outcomes[outcomes.length - 1]!.status).toBe('fulfilled'); // the ball always commits
    const userOutcomes = outcomes.slice(0, -1);

    let accepted = 0;
    let locked = 0;
    for (const outcome of userOutcomes) {
      if (outcome.status === 'fulfilled') {
        accepted += 1;
        expect(outcome.value.over).toBe(2);
      } else {
        locked += 1;
        expect(outcome.reason).toMatchObject({ status: 409, code: 'PREDICTION_LOCKED' });
      }
    }
    expect(accepted + locked).toBe(users.length);

    // Every accepted prediction is persisted; rejected users have no rows.
    const rows = await prisma.prediction.findMany({ where: { matchId: 'demo', overNumber: 2 } });
    expect(rows).toHaveLength(accepted);
    expect(rows.every((r) => r.inningsNumber === 1)).toBe(true);

    // Once the first ball of over 2 has committed, no further prediction is accepted.
    const late = await createFan();
    await expect(predict(late, 1, 2, '6-10')).rejects.toMatchObject({
      status: 409,
      code: 'PREDICTION_LOCKED',
    });
    expect(await prisma.prediction.count({ where: { userId: late } })).toBe(0);
  });

  it('serialises a prediction racing a wide that starts the target over', async () => {
    await startMatch();
    await bowl([0, 0, 0, 0, 0, 0]); // over 1 complete
    const users = await Promise.all(Array.from({ length: 6 }, () => createFan()));

    const submissions = users.map((u) => predict(u, 1, 2, '6-10'));
    const wide = deliver({ kind: 'WIDE', battingRuns: 0 });
    const outcomes = await Promise.allSettled([...submissions, wide]);

    expect(outcomes[outcomes.length - 1]!.status).toBe('fulfilled');
    for (const outcome of outcomes.slice(0, -1)) {
      if (outcome.status === 'rejected') {
        expect(outcome.reason).toMatchObject({ status: 409, code: 'PREDICTION_LOCKED' });
      }
    }
    const ball = await prisma.ball.findFirstOrThrow({ where: { matchId: 'demo', overNumber: 2 } });
    expect(ball.extraType).toBe('WIDE');
    expect(ball.isLegal).toBe(false);

    const late = await createFan();
    await expect(predict(late, 1, 2, '0-5')).rejects.toMatchObject({
      status: 409,
      code: 'PREDICTION_LOCKED',
    });
  });

  it('allows a prediction submitted just before the first ball of the target over and scores it', async () => {
    await startMatch();
    await bowl([0, 0, 0, 0, 0, 0]); // over 1 complete
    const user = await createFan();
    await predict(user, 1, 2, '0-5'); // commits before over 2 starts
    await bowl([0, 0, 0, 0, 0, 0]); // over 2 completes with 0 runs
    const row = await prisma.prediction.findFirstOrThrow({ where: { userId: user } });
    expect(row).toMatchObject({
      status: 'SCORED',
      points: 10,
      actualRuns: 0,
      actualBucket: 'ZERO_TO_FIVE',
    });
  });
});

/** Inserts a scored/pending prediction row directly for deterministic leaderboard fixtures. */
async function insertPrediction(opts: {
  userId: string;
  inningsId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  status: 'PENDING' | 'SCORED' | 'VOID';
  points?: number;
  actualRuns?: number | null;
  actualBucket?: PredictionBucket | null;
  scoredAt?: Date | null;
  matchId?: string;
}): Promise<void> {
  await prisma.prediction.create({
    data: {
      matchId: opts.matchId ?? 'demo',
      inningsId: opts.inningsId,
      userId: opts.userId,
      inningsNumber: opts.inningsNumber,
      overNumber: opts.overNumber,
      bucket: opts.bucket,
      status: opts.status,
      points: opts.points ?? 0,
      actualRuns: opts.actualRuns ?? null,
      actualBucket: opts.actualBucket ?? null,
      scoredAt: opts.scoredAt ?? null,
    },
  });
}

describe('leaderboard aggregation and ranking', () => {
  async function currentInningsId(): Promise<string> {
    const innings = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 1, inningsNumber: 1 },
    });
    return innings.id;
  }

  it('returns an empty leaderboard when there are no scored predictions', async () => {
    await startMatch();
    const result = await getLeaderboard('demo');
    expect(result.matchId).toBe('demo');
    expect(result.leaderboard).toEqual([]);
    expect(typeof result.generatedAt).toBe('string');
  });

  it('aggregates points, exact/adjacent counts and excludes pending predictions', async () => {
    await startMatch();
    const inningsId = await currentInningsId();
    const a = await createFan('Alice');
    const b = await createFan('Bob');
    const c = await createFan('Cara');
    const d = await createFan('Dan');
    const e = await createFan('Eve');
    const t1 = new Date('2026-01-01T10:00:00.000Z');
    const t2 = new Date('2026-01-01T10:05:00.000Z');

    // Alice: 2 exact = 20 points
    await insertPrediction({
      userId: a,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualRuns: 2,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: t1,
    });
    await insertPrediction({
      userId: a,
      inningsId,
      inningsNumber: 1,
      overNumber: 2,
      bucket: 'SIX_TO_TEN',
      status: 'SCORED',
      points: 10,
      actualRuns: 8,
      actualBucket: 'SIX_TO_TEN',
      scoredAt: t2,
    });
    // Bob: 1 exact + 1 adjacent = 13 points
    await insertPrediction({
      userId: b,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'SIX_TO_TEN',
      status: 'SCORED',
      points: 10,
      actualRuns: 8,
      actualBucket: 'SIX_TO_TEN',
      scoredAt: t1,
    });
    await insertPrediction({
      userId: b,
      inningsId,
      inningsNumber: 1,
      overNumber: 2,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 3,
      actualRuns: 3,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: t2,
    });
    // Cara: 1 exact = 10 points
    await insertPrediction({
      userId: c,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ELEVEN_PLUS',
      status: 'SCORED',
      points: 10,
      actualRuns: 15,
      actualBucket: 'ELEVEN_PLUS',
      scoredAt: t1,
    });
    // Dan: 1 incorrect = 0 points (still on the leaderboard)
    await insertPrediction({
      userId: d,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ELEVEN_PLUS',
      status: 'SCORED',
      points: 0,
      actualRuns: 2,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: t1,
    });
    // Eve: only a pending prediction → excluded from the leaderboard
    await insertPrediction({
      userId: e,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'PENDING',
    });

    const { leaderboard } = await getLeaderboard('demo');
    expect(leaderboard.map((x) => [x.name, x.rank, x.points])).toEqual([
      ['Alice', 1, 20],
      ['Bob', 2, 13],
      ['Cara', 3, 10],
      ['Dan', 4, 0],
    ]);
    expect(leaderboard[0]).toMatchObject({
      exactPredictions: 2,
      adjacentPredictions: 0,
      totalPredictions: 2,
    });
    expect(leaderboard[1]).toMatchObject({
      exactPredictions: 1,
      adjacentPredictions: 1,
      totalPredictions: 2,
    });
    expect(leaderboard[3]).toMatchObject({
      exactPredictions: 0,
      adjacentPredictions: 0,
      totalPredictions: 1,
    });

    // Privacy: only the public fields are exposed.
    for (const entry of leaderboard) {
      expect(Object.keys(entry).sort()).toEqual([
        'adjacentPredictions',
        'exactPredictions',
        'name',
        'points',
        'rank',
        'totalPredictions',
        'userId',
      ]);
      expect(JSON.stringify(entry)).not.toContain('@');
    }
  });

  it('uses standard competition ranking with deterministic tie-breakers', async () => {
    await startMatch();
    const inningsId = await currentInningsId();
    const u1 = await createFan('Tie A');
    const u2 = await createFan('Tie B');
    const u3 = await createFan('Third');
    const u4 = await createFan('Fourth');
    const t = new Date('2026-01-01T10:00:00.000Z');

    // u1 & u2: identical (10 points, 1 exact, same scoredAt) → share rank 1.
    await insertPrediction({
      userId: u1,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: t,
    });
    await insertPrediction({
      userId: u2,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: t,
    });
    // u3: 3 points → next rank skips to 3.
    await insertPrediction({
      userId: u3,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 3,
      actualBucket: 'SIX_TO_TEN',
      scoredAt: t,
    });
    await insertPrediction({
      userId: u4,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 0,
      actualBucket: 'ELEVEN_PLUS',
      scoredAt: t,
    });

    const { leaderboard } = await getLeaderboard('demo');
    const rankByName = new Map(leaderboard.map((x) => [x.name, x.rank]));
    expect(rankByName.get('Tie A')).toBe(1);
    expect(rankByName.get('Tie B')).toBe(1);
    expect(rankByName.get('Third')).toBe(3);
    expect(rankByName.get('Fourth')).toBe(4);
    // Stable deterministic ordering among tied entries (userId ascending).
    const tied = leaderboard.filter((x) => x.rank === 1);
    expect(tied.map((x) => x.userId)).toEqual([...tied.map((x) => x.userId)].sort());
  });

  it('breaks a tie by earliest achievement of the tied score (ignoring later zero-point predictions)', async () => {
    await startMatch();
    const inningsId = await currentInningsId();
    // z-user scored 10 points first (10:00) and later scored 0 points (10:10).
    const zUser = await createFan('Early');
    const aUser = await createFan('Late');
    await insertPrediction({
      userId: zUser,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: new Date('2026-01-01T10:00:00.000Z'),
    });
    await insertPrediction({
      userId: zUser,
      inningsId,
      inningsNumber: 1,
      overNumber: 2,
      bucket: 'ELEVEN_PLUS',
      status: 'SCORED',
      points: 0,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: new Date('2026-01-01T10:10:00.000Z'),
    });
    await insertPrediction({
      userId: aUser,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: new Date('2026-01-01T10:05:00.000Z'),
    });

    const { leaderboard } = await getLeaderboard('demo');
    expect(leaderboard.map((x) => [x.name, x.rank, x.points])).toEqual([
      ['Early', 1, 10],
      ['Late', 2, 10],
    ]);
  });

  it('aggregates scored predictions across historical cycles of the match', async () => {
    await startMatch();
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    const innings1 = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 1, inningsNumber: 1 },
    });
    const cycle2Innings = await prisma.innings.create({
      data: {
        matchId: 'demo',
        cycleNumber: 2,
        inningsNumber: 1,
        battingTeamId: match.homeTeamId,
        bowlingTeamId: match.awayTeamId,
        status: 'COMPLETED',
      },
    });
    const user = await createFan('Cycle Fan');
    await insertPrediction({
      userId: user,
      inningsId: innings1.id,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: new Date('2026-01-01T10:00:00.000Z'),
    });
    await insertPrediction({
      userId: user,
      inningsId: cycle2Innings.id,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'SIX_TO_TEN',
      status: 'SCORED',
      points: 10,
      actualBucket: 'SIX_TO_TEN',
      scoredAt: new Date('2026-01-01T11:00:00.000Z'),
    });

    const { leaderboard } = await getLeaderboard('demo');
    expect(leaderboard).toHaveLength(1);
    expect(leaderboard[0]).toMatchObject({
      name: 'Cycle Fan',
      points: 20,
      exactPredictions: 2,
      adjacentPredictions: 0,
      totalPredictions: 2,
      rank: 1,
    });
  });

  it('excludes VOID and PENDING predictions from points and totals', async () => {
    await startMatch();
    const inningsId = await currentInningsId();
    const user = await createFan('Void Fan');
    await insertPrediction({
      userId: user,
      inningsId,
      inningsNumber: 1,
      overNumber: 1,
      bucket: 'ZERO_TO_FIVE',
      status: 'SCORED',
      points: 10,
      actualBucket: 'ZERO_TO_FIVE',
      scoredAt: new Date(),
    });
    await insertPrediction({
      userId: user,
      inningsId,
      inningsNumber: 1,
      overNumber: 2,
      bucket: 'ELEVEN_PLUS',
      status: 'VOID',
      scoredAt: new Date(),
    });
    await insertPrediction({
      userId: user,
      inningsId,
      inningsNumber: 1,
      overNumber: 3,
      bucket: 'ELEVEN_PLUS',
      status: 'PENDING',
    });

    const { leaderboard } = await getLeaderboard('demo');
    expect(leaderboard).toHaveLength(1);
    expect(leaderboard[0]).toMatchObject({
      points: 10,
      exactPredictions: 1,
      adjacentPredictions: 0,
      totalPredictions: 1,
    });
  });

  it('throws MATCH_NOT_FOUND for an unknown match', async () => {
    await expect(getLeaderboard('nope')).rejects.toMatchObject({
      status: 404,
      code: 'MATCH_NOT_FOUND',
    });
  });
});
