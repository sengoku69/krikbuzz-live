import { ballLabel, type BallEvent, type DeliveryInput, type MatchResult } from '@krikbuzz/shared';
import {
  DeliveryValidationError,
  applyDelivery,
  evaluateMatchResult,
  extraTypeFor,
  isLegalDelivery,
  rotateStrike,
  validateDelivery,
} from '@krikbuzz/cricket-engine';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { createModuleLogger } from '../../config/logger.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { notifyBallCommitted } from '../../websocket/ball-events.notifier.js';
import {
  scoreOverPredictions,
  voidPendingPredictionsAfter,
} from '../predictions/scoring.service.js';
import { enqueueInningsSummary } from '../ai-summary/summary.service.js';
import { enqueueNotification } from '../notifications/notifications.service.js';

const log = createModuleLogger('delivery');

/** Serialises all delivery processing for a match (in-process mutex). */
const matchQueues = new Map<string, Promise<unknown>>();

function withMatchMutex<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
  const previous = matchQueues.get(matchId) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  const tracked = run.then(
    () => undefined,
    () => undefined,
  );
  matchQueues.set(matchId, tracked);
  void tracked.then(() => {
    if (matchQueues.get(matchId) === tracked) matchQueues.delete(matchId);
  });
  return run;
}

type PlayerRow = {
  id: string;
  name: string;
  shortName: string;
  role: string;
  battingOrder: number;
  teamId: string;
};

type Tx = Prisma.TransactionClient;

/** Picks the next bowler for an over, rotating between the team's bowlers. */
async function pickBowler(
  tx: Tx,
  bowlingTeamId: string,
  overNumber: number,
  previousBowlerId: string | null,
): Promise<PlayerRow> {
  const players = await tx.player.findMany({
    where: { teamId: bowlingTeamId },
    orderBy: [{ battingOrder: 'asc' }, { id: 'asc' }],
  });
  const bowlers = players.filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');
  const pool = bowlers.length > 0 ? bowlers : players;
  const idx = (overNumber - 1) % pool.length;
  let chosen = pool[idx]!;
  if (chosen.id === previousBowlerId && pool.length > 1) {
    chosen = pool[(idx + 1) % pool.length]!;
  }
  return chosen;
}

/** Finds the next batter to come in, based on the team's batting order. */
async function pickIncomingBatter(
  tx: Tx,
  matchId: string,
  cycleNumber: number,
  inningsNumber: number,
  battingTeamId: string,
  excludedIds: string[],
): Promise<PlayerRow | null> {
  const [players, dismissed, currentBatters] = await Promise.all([
    tx.player.findMany({
      where: { teamId: battingTeamId },
      orderBy: [{ battingOrder: 'asc' }, { id: 'asc' }],
    }),
    tx.ball.findMany({
      where: { matchId, cycleNumber, innings: { inningsNumber } },
      select: { dismissedBatterId: true },
    }),
    tx.innings.findFirst({
      where: { matchId, cycleNumber, inningsNumber },
      select: { strikerId: true, nonStrikerId: true },
    }),
  ]);

  const used = new Set<string>(excludedIds);
  for (const d of dismissed) if (d.dismissedBatterId) used.add(d.dismissedBatterId);
  if (currentBatters?.strikerId) used.add(currentBatters.strikerId);
  if (currentBatters?.nonStrikerId) used.add(currentBatters.nonStrikerId);

  return players.find((p) => !used.has(p.id)) ?? null;
}

async function createInnings(
  tx: Tx,
  match: { id: string; homeTeamId: string; awayTeamId: string },
  cycleNumber: number,
  inningsNumber: number,
  now: Date,
) {
  const battingTeamId = inningsNumber === 1 ? match.homeTeamId : match.awayTeamId;
  const bowlingTeamId = inningsNumber === 1 ? match.awayTeamId : match.homeTeamId;

  const batters = await tx.player.findMany({
    where: { teamId: battingTeamId },
    orderBy: [{ battingOrder: 'asc' }, { id: 'asc' }],
    take: 2,
  });
  const bowler = await pickBowler(tx, bowlingTeamId, 1, null);

  return tx.innings.create({
    data: {
      matchId: match.id,
      cycleNumber,
      inningsNumber,
      battingTeamId,
      bowlingTeamId,
      status: 'IN_PROGRESS',
      strikerId: batters[0]?.id ?? null,
      nonStrikerId: batters[1]?.id ?? null,
      bowlerId: bowler.id,
      startedAt: now,
    },
  });
}

/**
 * Transitions an UPCOMING match to LIVE by creating the first cycle and
 * innings before any ball is bowled. This opens the pre-first-ball window
 * where fans can predict over 1. Idempotent: does nothing when the match has
 * already started or a cycle/innings already exists.
 */
export async function startMatchIfNeeded(
  prisma: PrismaClient,
  matchId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new NotFoundError(`Match "${matchId}" not found`);
    }
    const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
    if (match.status !== 'UPCOMING' && match.currentInnings > 0) return false;

    const existingInnings = await tx.innings.findFirst({
      where: { matchId, cycleNumber: match.cycleNumber, inningsNumber: 1 },
      select: { id: true },
    });
    if (existingInnings) return false;

    await tx.matchCycle.upsert({
      where: { matchId_cycleNumber: { matchId, cycleNumber: match.cycleNumber } },
      update: {},
      create: {
        matchId,
        cycleNumber: match.cycleNumber,
        status: 'IN_PROGRESS',
        startedAt: now,
      },
    });
    await createInnings(tx, match, match.cycleNumber, 1, now);
    await tx.match.update({
      where: { id: matchId },
      data: {
        status: 'LIVE',
        currentInnings: 1,
        currentScore: 0,
        wickets: 0,
        legalBalls: 0,
        startedAt: match.startedAt ?? now,
      },
    });
    return true;
  });
}

export interface ProcessDeliveryOptions {
  matchId: string;
  delivery: DeliveryInput;
  /** Override clock (tests). */
  now?: Date;
}

/**
 * Processes one delivery inside a single database transaction:
 * row-locks the match, allocates the next sequence, persists the ball,
 * updates the innings scoreboard and striker/bowler state, and handles
 * innings / cycle transitions. All-or-nothing.
 */
export async function processDelivery(
  prisma: PrismaClient,
  options: ProcessDeliveryOptions,
): Promise<BallEvent> {
  const { matchId, delivery } = options;

  try {
    validateDelivery(delivery);
  } catch (err) {
    if (err instanceof DeliveryValidationError) {
      throw new ConflictError(err.message);
    }
    throw err;
  }

  return withMatchMutex(matchId, async () => {
    const now = options.now ?? new Date();

    const committed = await prisma.$transaction(async (tx) => {
      // Row-level lock on the match serialises concurrent writers across
      // processes and connections. Everything below happens under this lock.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundError(`Match "${matchId}" not found`);
      }

      const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });
      const cycleNumber = match.cycleNumber;

      let innings = await tx.innings.findFirst({
        where: { matchId, cycleNumber, status: 'IN_PROGRESS' },
        orderBy: { inningsNumber: 'asc' },
      });

      if (!innings) {
        // Match shell (UPCOMING / no innings yet): create the first innings
        // of the current cycle.
        innings = await tx.innings.findFirst({
          where: { matchId, cycleNumber, inningsNumber: 1 },
        });
        if (!innings) {
          innings = await createInnings(tx, match, cycleNumber, 1, now);
        }
      }

      const firstInnings =
        innings.inningsNumber === 2
          ? await tx.innings.findFirst({
              where: { matchId, cycleNumber, inningsNumber: 1 },
            })
          : null;

      const target =
        innings.inningsNumber === 2 && firstInnings ? firstInnings.totalRuns + 1 : null;

      const outcome = applyDelivery(
        {
          totalRuns: innings.totalRuns,
          wickets: innings.wickets,
          legalBalls: innings.legalBalls,
        },
        delivery,
        { target },
      );

      // Ensure we have a striker and non-striker (fresh innings setup).
      let strikerId = innings.strikerId;
      let nonStrikerId = innings.nonStrikerId;
      if (!strikerId || !nonStrikerId) {
        const batters = await tx.player.findMany({
          where: { teamId: innings.battingTeamId },
          orderBy: [{ battingOrder: 'asc' }, { id: 'asc' }],
          take: 2,
        });
        strikerId = strikerId ?? batters[0]?.id ?? null;
        nonStrikerId = nonStrikerId ?? batters[1]?.id ?? null;
      }
      const bowlerId = innings.bowlerId;

      const sequence = match.sequence + 1;

      const ball = await tx.ball.create({
        data: {
          matchId,
          inningsId: innings.id,
          cycleNumber,
          sequence,
          overNumber: outcome.overNumber,
          deliveryNumber: outcome.deliveryNumber,
          battingRuns: outcome.battingRuns,
          extras: outcome.extras,
          totalRuns: outcome.totalRuns,
          isLegal: outcome.isLegal,
          extraType: extraTypeFor(delivery),
          wicketType: outcome.wicketType,
          strikerId,
          nonStrikerId,
          bowlerId,
          dismissedBatterId: outcome.isWicket
            ? outcome.dismissedBatter === 'NON_STRIKER'
              ? nonStrikerId
              : strikerId
            : null,
          createdAt: now,
        },
      });

      // Durable AI commentary outbox entry — committed atomically with the ball.
      // Generation happens asynchronously; AI failures never block delivery.
      await tx.commentary.create({
        data: {
          matchId,
          ballSequence: sequence,
          text: '',
          provider: 'TEMPLATE',
          generationStatus: 'PENDING',
        },
      });

      // Update innings aggregates + strike/bowler state.
      const nextInningsData: Prisma.InningsUpdateInput = {
        totalRuns: outcome.state.totalRuns,
        wickets: outcome.state.wickets,
        legalBalls: outcome.state.legalBalls,
        status: outcome.inningsCompleted ? 'COMPLETED' : 'IN_PROGRESS',
        ...(outcome.inningsCompleted ? { completedAt: now } : {}),
      };

      let nextStriker: string | null;
      let nextNonStriker: string | null;
      let nextBowlerId: string | null;

      if (!outcome.inningsCompleted) {
        nextBowlerId = outcome.overCompleted
          ? (await pickBowler(tx, innings.bowlingTeamId, outcome.overNumber + 1, bowlerId)).id
          : bowlerId;

        let incomingBatterId: string | null = null;
        if (outcome.isWicket) {
          const dismissedId = outcome.dismissedBatter === 'NON_STRIKER' ? nonStrikerId : strikerId;
          const replacement = await pickIncomingBatter(
            tx,
            matchId,
            cycleNumber,
            innings.inningsNumber,
            innings.battingTeamId,
            dismissedId ? [dismissedId] : [],
          );
          incomingBatterId = replacement?.id ?? null;
        }

        const rotated = rotateStrike(
          { strikerId, nonStrikerId, incomingBatterId },
          delivery,
          outcome,
        );
        nextStriker = rotated.strikerId;
        nextNonStriker = rotated.nonStrikerId;
      } else {
        nextStriker = null;
        nextNonStriker = null;
        nextBowlerId = null;
      }

      await tx.innings.update({
        where: { id: innings.id },
        data: {
          ...nextInningsData,
          striker: nextStriker ? { connect: { id: nextStriker } } : { disconnect: true },
          nonStriker: nextNonStriker ? { connect: { id: nextNonStriker } } : { disconnect: true },
          bowler: nextBowlerId ? { connect: { id: nextBowlerId } } : { disconnect: true },
        },
      });

      // ── Prediction scoring (same transaction as the ball) ────────────────
      // An over completes on its 6th legal ball; an innings can also end
      // mid-over (all out, target reached or the final delivery), in which
      // case the partial over is scored from its persisted deliveries.
      if (outcome.overCompleted || outcome.inningsCompleted) {
        await scoreOverPredictions(tx, innings.id, outcome.overNumber, now);
      }
      if (outcome.inningsCompleted) {
        await voidPendingPredictionsAfter(tx, innings.id, outcome.overNumber, now);
      }

      // ── Push notification outbox (same transaction as the ball) ──────────
      // One durable job per notable delivery; the background worker resolves
      // the message from persisted rows and dispatches asynchronously, so a
      // failing push service can never block or roll back ball processing.
      if (outcome.isWicket) {
        await enqueueNotification(tx, {
          eventType: 'WICKET',
          matchId,
          ballSequence: sequence,
          dedupeKey: `ball:${matchId}:${sequence}:WICKET`,
          payload: {},
        });
      } else if (outcome.isLegal && (outcome.battingRuns === 4 || outcome.battingRuns === 6)) {
        await enqueueNotification(tx, {
          eventType: 'BOUNDARY',
          matchId,
          ballSequence: sequence,
          dedupeKey: `ball:${matchId}:${sequence}:BOUNDARY`,
          payload: { runs: outcome.battingRuns },
        });
      }
      if (outcome.overCompleted && !outcome.inningsCompleted) {
        await enqueueNotification(tx, {
          eventType: 'OVER_COMPLETED',
          matchId,
          ballSequence: sequence,
          dedupeKey: `over:${matchId}:${cycleNumber}:${innings.inningsNumber}:${outcome.overNumber}`,
          payload: {},
        });
      }

      // ── Innings / match cycle transitions ────────────────────────────────
      if (!outcome.inningsCompleted) {
        await tx.match.update({
          where: { id: matchId },
          data: {
            status: 'LIVE',
            sequence,
            currentInnings: innings.inningsNumber,
            currentScore: outcome.state.totalRuns,
            wickets: outcome.state.wickets,
            legalBalls: outcome.state.legalBalls,
            startedAt: match.startedAt ?? now,
            lastBallAt: now,
          },
        });
      } else if (innings.inningsNumber === 1) {
        // First innings done: start the second innings in the same cycle and
        // queue a durable AI innings summary (idempotent: one per innings row).
        await createInnings(tx, match, cycleNumber, 2, now);
        await enqueueInningsSummary(tx, {
          matchId,
          inningsId: innings.id,
          cycleNumber,
          inningsNumber: 1,
        });
        await tx.match.update({
          where: { id: matchId },
          data: {
            status: 'LIVE',
            sequence,
            currentInnings: 2,
            currentScore: 0,
            wickets: 0,
            legalBalls: 0,
            startedAt: match.startedAt ?? now,
            lastBallAt: now,
          },
        });
      } else {
        // Second innings done: evaluate the result and close the cycle.
        const evaluated = evaluateMatchResult({
          firstInningsRuns: firstInnings?.totalRuns ?? 0,
          secondInningsRuns: outcome.state.totalRuns,
          secondInningsWickets: outcome.state.wickets,
          secondInningsLegalBalls: outcome.state.legalBalls,
          maxLegalBalls: 120,
        });
        // The second innings is complete here, so the result is never IN_PROGRESS.
        const result: MatchResult = evaluated === 'IN_PROGRESS' ? 'DEFENDING_WON' : evaluated;

        await tx.matchCycle.upsert({
          where: { matchId_cycleNumber: { matchId, cycleNumber } },
          update: { status: 'COMPLETED', result, completedAt: now },
          create: { matchId, cycleNumber, status: 'COMPLETED', result, completedAt: now },
        });

        const nextCycle = cycleNumber + 1;

        await tx.match.update({
          where: { id: matchId },
          data: {
            status: 'LIVE',
            sequence,
            cycleNumber: nextCycle,
            result,
            currentInnings: 1,
            currentScore: 0,
            wickets: 0,
            legalBalls: 0,
            lastBallAt: now,
            completedAt: now,
          },
        });

        await tx.matchCycle.create({
          data: { matchId, cycleNumber: nextCycle, status: 'IN_PROGRESS', startedAt: now },
        });

        // Prepare the first innings of the new cycle so the scoreboard shows
        // openers and a bowler immediately.
        await createInnings(tx, match, nextCycle, 1, now);

        // Queue the second innings summary (one per innings row, idempotent)
        // and a match-completion push job — both inside the same transaction.
        await enqueueInningsSummary(tx, {
          matchId,
          inningsId: innings.id,
          cycleNumber,
          inningsNumber: 2,
        });
        await enqueueNotification(tx, {
          eventType: 'MATCH_COMPLETED',
          matchId,
          ballSequence: sequence,
          dedupeKey: `match-complete:${matchId}:${cycleNumber}`,
          payload: { cycle: cycleNumber },
        });

        log.info(
          { matchId, cycle: nextCycle, result, sequence },
          'Demo cycle completed — starting new cycle',
        );
      }

      return toBallEvent(ball);
    });

    // The transaction has committed — now it is safe to notify realtime
    // subscribers (Redis Pub/Sub fan-out). A notification failure never
    // affects the committed ball.
    notifyBallCommitted(committed);
    return committed;
  });
}

export function toBallEvent(ball: {
  id: string;
  matchId: string;
  inningsId: string;
  cycleNumber: number;
  sequence: number;
  overNumber: number;
  deliveryNumber: number;
  battingRuns: number;
  extras: number;
  totalRuns: number;
  isLegal: boolean;
  extraType: string | null;
  wicketType: string | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  dismissedBatterId: string | null;
  createdAt: Date;
}): BallEvent {
  const extraType = (ball.extraType ?? null) as BallEvent['extraType'];
  const wicketType = (ball.wicketType ?? null) as BallEvent['wicketType'];
  return {
    id: ball.id,
    matchId: ball.matchId,
    inningsId: ball.inningsId,
    sequence: ball.sequence,
    cycleNumber: ball.cycleNumber,
    overNumber: ball.overNumber,
    deliveryNumber: ball.deliveryNumber,
    battingRuns: ball.battingRuns,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    extraType,
    wicketType,
    strikerId: ball.strikerId,
    nonStrikerId: ball.nonStrikerId,
    bowlerId: ball.bowlerId,
    dismissedBatterId: ball.dismissedBatterId,
    label: ballLabel({
      battingRuns: ball.battingRuns,
      extras: ball.extras,
      isLegal: ball.isLegal,
      extraType,
      wicketType,
    }),
    createdAt: ball.createdAt.toISOString(),
  };
}

export { isLegalDelivery };
