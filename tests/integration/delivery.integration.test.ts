import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DeliveryInput } from '@krikbuzz/shared';
import { createTestPrisma, resetDatabase } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

let prisma: PrismaClient;

beforeAll(() => {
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

async function deliver(delivery: DeliveryInput) {
  return processDelivery(prisma, { matchId: 'demo', delivery });
}

describe('ball persistence and scoreboard consistency', () => {
  it('persists a ball and updates match and innings atomically', async () => {
    const ball = await deliver(normal(4));

    expect(ball.sequence).toBe(1);
    expect(ball.overNumber).toBe(1);
    expect(ball.deliveryNumber).toBe(1);
    expect(ball.totalRuns).toBe(4);
    expect(ball.label).toBe('4');
    expect(ball.strikerId).toBeTruthy();
    expect(ball.nonStrikerId).toBeTruthy();
    expect(ball.bowlerId).toBeTruthy();

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.status).toBe('LIVE');
    expect(match.sequence).toBe(1);
    expect(match.currentInnings).toBe(1);
    expect(match.currentScore).toBe(4);
    expect(match.legalBalls).toBe(1);
    expect(match.wickets).toBe(0);

    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    expect(innings.totalRuns).toBe(4);
    expect(innings.legalBalls).toBe(1);
    expect(innings.status).toBe('IN_PROGRESS');
    expect(await prisma.ball.count()).toBe(1);
  });

  it('allocates strictly increasing sequences across all delivery kinds', async () => {
    const deliveries: DeliveryInput[] = [
      normal(1),
      { kind: 'WIDE', battingRuns: 0 },
      { kind: 'NO_BALL', battingRuns: 2 },
      { kind: 'BYE', battingRuns: 0, extraRuns: 1 },
      { kind: 'LEG_BYE', battingRuns: 0, extraRuns: 1 },
      normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }),
      normal(6),
    ];
    const balls = [];
    for (const d of deliveries) balls.push(await deliver(d));

    expect(balls.map((b) => b.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(balls.map((b) => b.label)).toEqual(['1', 'wd', 'nb+2', '1b', '1lb', 'W', '6']);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    // 1 + 1(wide) + 3(nb+2) + 1(bye) + 1(leg bye) + 0 + 6 = 13
    expect(match.currentScore).toBe(13);
    // legal balls: 1 + 0 + 0 + 1 + 1 + 1 + 1 = 5
    expect(match.legalBalls).toBe(5);
    expect(match.wickets).toBe(1);
  });

  it('rejects an invalid delivery without writing anything', async () => {
    await expect(deliver({ kind: 'WIDE', battingRuns: 2 })).rejects.toThrow(
      /wide delivery cannot have runs off the bat/i,
    );

    expect(await prisma.ball.count()).toBe(0);
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.sequence).toBe(0);
    expect(match.status).toBe('UPCOMING');
  });

  it('rolls back the whole transaction when a later write fails', async () => {
    await deliver(normal(1));

    const matchBefore = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    const inningsBefore = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });

    // A temporary trigger makes the final Match update fail after the Ball and
    // Innings rows have already been written inside the same transaction.
    const nextSequence = matchBefore.sequence + 1;
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION test_fail_match_update() RETURNS trigger AS $$
      BEGIN
        IF NEW."sequence" = ${nextSequence} THEN
          RAISE EXCEPTION 'forced failure for rollback test';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(
      'CREATE TRIGGER test_fail_match_update_trg BEFORE UPDATE ON "Match" FOR EACH ROW EXECUTE FUNCTION test_fail_match_update()',
    );

    try {
      await expect(deliver(normal(4))).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER IF EXISTS test_fail_match_update_trg ON "Match"',
      );
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS test_fail_match_update()');
    }

    // Nothing from the failed delivery may be visible.
    expect(await prisma.ball.count()).toBe(1);
    const matchAfter = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    const inningsAfter = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    expect(matchAfter.sequence).toBe(matchBefore.sequence);
    expect(matchAfter.currentScore).toBe(matchBefore.currentScore);
    expect(inningsAfter.totalRuns).toBe(inningsBefore.totalRuns);
    expect(inningsAfter.legalBalls).toBe(inningsBefore.legalBalls);

    // And the next delivery proceeds normally with the next sequence.
    const recovered = await deliver(normal(2));
    expect(recovered.sequence).toBe(nextSequence);
  });

  it('serialises concurrent deliveries without duplicate sequences or lost runs', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => deliver(normal(1))));

    const sequences = results.map((b) => b.sequence).sort((a, b) => a - b);
    expect(sequences).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.sequence).toBe(12);
    expect(match.currentScore).toBe(12);
    expect(match.legalBalls).toBe(12);
    expect(await prisma.ball.count()).toBe(12);
  });

  it('rotates strike and brings in the next batter on a wicket', async () => {
    // Over 1: opener A on strike; single swaps to B.
    const first = await deliver(normal(1));
    expect(first.strikerId).toBeTruthy();
    expect(first.nonStrikerId).toBeTruthy();

    // Second ball: B on strike; bowled. The ball row records the batter facing it.
    const second = await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    expect(second.strikerId).toBe(first.nonStrikerId);
    expect(second.dismissedBatterId).toBe(first.nonStrikerId);

    // Innings state after the ball: a new batter takes the striker's end and
    // A stays at the non-striker's end (no run, so no swap).
    const innings = await prisma.innings.findFirstOrThrow({ where: { matchId: 'demo' } });
    expect(innings.strikerId).not.toBe(first.strikerId);
    expect(innings.strikerId).not.toBe(first.nonStrikerId);
    expect(innings.strikerId).toBeTruthy();
    expect(innings.nonStrikerId).toBe(first.strikerId);
  });

  it('rotates the bowler at the end of an over', async () => {
    let last;
    for (let i = 0; i < 6; i += 1) last = await deliver(normal(0));
    expect(last!.overNumber).toBe(1);
    expect(last!.deliveryNumber).toBe(6);

    const next = await deliver(normal(0));
    expect(next.overNumber).toBe(2);
    expect(next.deliveryNumber).toBe(1);
    expect(next.bowlerId).not.toBe(last!.bowlerId);
  });
});

describe('innings and match cycle transitions', () => {
  it('starts the second innings when the first is completed', async () => {
    // 20 overs of singles: 120 legal balls ends the first innings.
    let last;
    for (let i = 0; i < 120; i += 1) last = await deliver(normal(1));
    expect(last!.sequence).toBe(120);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentInnings).toBe(2);
    expect(match.cycleNumber).toBe(1);
    expect(match.status).toBe('LIVE');
    expect(match.currentScore).toBe(0);
    expect(match.legalBalls).toBe(0);

    const innings = await prisma.innings.findMany({
      where: { matchId: 'demo', cycleNumber: 1 },
      orderBy: { inningsNumber: 'asc' },
    });
    expect(innings).toHaveLength(2);
    expect(innings[0]!.status).toBe('COMPLETED');
    expect(innings[0]!.totalRuns).toBe(120);
    expect(innings[0]!.completedAt).toBeTruthy();
    expect(innings[1]!.status).toBe('IN_PROGRESS');
    expect(innings[1]!.battingTeamId).toBe(match.awayTeamId);
  });

  it('completes a cycle, starts the next and keeps history with a non-resetting sequence', async () => {
    // First innings: 120 singles = 120 runs (chase needs 121).
    for (let i = 0; i < 120; i += 1) await deliver(normal(1));
    // Second innings: 60 twos (=120) then a single to reach 121 in 61 balls.
    for (let i = 0; i < 60; i += 1) await deliver(normal(2));
    const last = await deliver(normal(1));
    expect(last.sequence).toBe(181);
    expect(last.cycleNumber).toBe(1);

    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.cycleNumber).toBe(2);
    expect(match.result).toBe('CHASING_WON');
    expect(match.status).toBe('LIVE');
    expect(match.currentInnings).toBe(1);
    expect(match.currentScore).toBe(0);
    expect(match.legalBalls).toBe(0);
    expect(match.sequence).toBe(181);

    const cycles = await prisma.matchCycle.findMany({
      where: { matchId: 'demo' },
      orderBy: { cycleNumber: 'asc' },
    });
    expect(cycles).toHaveLength(2);
    expect(cycles[0]).toMatchObject({ cycleNumber: 1, status: 'COMPLETED', result: 'CHASING_WON' });
    expect(cycles[1]).toMatchObject({ cycleNumber: 2, status: 'IN_PROGRESS', result: null });

    // All 181 historical balls are preserved.
    expect(await prisma.ball.count({ where: { matchId: 'demo' } })).toBe(181);
    expect(await prisma.ball.count({ where: { matchId: 'demo', cycleNumber: 1 } })).toBe(181);

    // Next delivery continues the sequence in cycle 2.
    const next = await deliver(normal(4));
    expect(next.sequence).toBe(182);
    expect(next.cycleNumber).toBe(2);
    expect(next.overNumber).toBe(1);
    expect(next.deliveryNumber).toBe(1);

    const matchAfter = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(matchAfter.currentScore).toBe(4);
  });

  it('handles a tie when the second innings ends level', async () => {
    for (let i = 0; i < 120; i += 1) await deliver(normal(1)); // 120
    // Second innings: 20 overs of 6 runs = 120 → tie.
    for (let i = 0; i < 120; i += 1) await deliver(normal(1));
    // Wait: that's 120 runs, but the chase would have won at 121 only. 120 = tie.
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.result).toBe('TIE');
    expect(match.cycleNumber).toBe(2);
  });

  it('completes the first innings at 10 wickets', async () => {
    for (let i = 0; i < 10; i += 1) {
      await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    }
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentInnings).toBe(2);
    const first = await prisma.innings.findFirstOrThrow({
      where: { matchId: 'demo', cycleNumber: 1, inningsNumber: 1 },
    });
    expect(first.status).toBe('COMPLETED');
    expect(first.wickets).toBe(10);
    expect(first.legalBalls).toBe(10);
  });

  it('persists state across a simulated restart (no duplicate demo data)', async () => {
    await deliver(normal(4));
    await deliver(normal(2));
    // Simulate a restart: re-run idempotent initialisation.
    await ensureDemoData(prisma);
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.sequence).toBe(2);
    expect(match.currentScore).toBe(6);
    expect(await prisma.team.count()).toBe(4);
    expect(await prisma.player.count()).toBe(44);

    const next = await deliver(normal(1));
    expect(next.sequence).toBe(3);
  });
});
