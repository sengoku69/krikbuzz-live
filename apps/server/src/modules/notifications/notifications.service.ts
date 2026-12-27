import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { NotificationEventType } from '../../generated/prisma/client.js';
import { formatOvers } from '@krikbuzz/cricket-engine';
import { createModuleLogger } from '../../config/logger.js';
import { incCounter } from '../../lib/metrics.js';
import {
  getPushConfig,
  getPushTransport,
  isPushAvailable,
  type PushTarget,
} from './notifications.config.js';

const log = createModuleLogger('notifications');

type DbClient = PrismaClient | Prisma.TransactionClient;

/** Maximum delivery attempts before a job is marked FAILED. */
const MAX_ATTEMPTS = 4;
/** Subscriptions that fail this many times in a row are removed as expired. */
const MAX_SUBSCRIPTION_FAILURES = 5;

export interface NotificationPayload {
  title: string;
  body: string;
  /** Where clicking the notification should take the fan (same-origin path). */
  url: string;
  /** Collapse key so repeated updates for the same event replace each other. */
  tag: string;
}

export interface EnqueueNotificationInput {
  eventType: NotificationEventType;
  matchId: string;
  ballSequence?: number | null;
  /** Target fan for personal events (prediction results). Null = broadcast. */
  userId?: string | null;
  /** Idempotency key; enqueueing the same key twice is a no-op. */
  dedupeKey?: string | null;
  payload: Record<string, unknown>;
}

/**
 * Enqueues a push notification job inside the caller's transaction (or with
 * the given client). Uses the dedupe key for idempotency and never throws for
 * duplicates. Push dispatch happens later in a background worker, so this
 * adds no latency to ball processing or scoring.
 */
export async function enqueueNotification(
  db: DbClient,
  input: EnqueueNotificationInput,
): Promise<boolean> {
  try {
    await db.notificationJob.create({
      data: {
        eventType: input.eventType,
        matchId: input.matchId,
        ballSequence: input.ballSequence ?? null,
        userId: input.userId ?? null,
        dedupeKey: input.dedupeKey ?? null,
        payload: (input.payload ?? {}) as Prisma.InputJsonValue,
        status: 'PENDING',
      },
    });
    incCounter('krikbuzz_notification_jobs_enqueued_total', 'Push notification jobs enqueued', {
      event_type: input.eventType,
    });
    return true;
  } catch (err) {
    if (err instanceof Error && 'code' in err && (err as { code?: string }).code === 'P2002') {
      return false; // duplicate dedupeKey — already enqueued
    }
    // A notification enqueue failure must never fail the triggering business
    // transaction (ball processing, scoring). Log and continue.
    log.warn(
      { eventType: input.eventType, matchId: input.matchId, err: (err as Error).message },
      'Failed to enqueue notification job',
    );
    return false;
  }
}

/** Score/wickets/overs of an innings immediately after `sequence` (persisted balls). */
async function scoreAfterBall(
  prisma: PrismaClient,
  inningsId: string,
  sequence: number,
): Promise<{ runs: number; wickets: number; legalBalls: number; overNumber: number } | null> {
  const balls = await prisma.ball.findMany({
    where: { inningsId, sequence: { lte: sequence } },
    select: { totalRuns: true, isLegal: true, wicketType: true, overNumber: true, sequence: true },
    orderBy: { sequence: 'asc' },
  });
  if (balls.length === 0) return null;
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  for (const b of balls) {
    runs += b.totalRuns;
    if (b.isLegal) legalBalls += 1;
    if (b.wicketType && b.wicketType !== 'RETIRED_HURT') wickets += 1;
  }
  const last = balls[balls.length - 1]!;
  return { runs, wickets, legalBalls, overNumber: last.overNumber };
}

/** Resolves the human-readable payload for a notification job from persisted rows. */
async function buildPayload(
  prisma: PrismaClient,
  job: {
    eventType: NotificationEventType;
    matchId: string;
    ballSequence: number | null;
    userId: string | null;
    payload: Prisma.JsonValue;
  },
): Promise<NotificationPayload | null> {
  const data = (job.payload ?? {}) as Record<string, unknown>;
  const match = await prisma.match.findUnique({
    where: { id: job.matchId },
    include: { homeTeam: true, awayTeam: true },
  });
  if (!match) return null;
  const matchUrl = `/matches/${match.id}`;

  switch (job.eventType) {
    case 'WICKET':
    case 'BOUNDARY':
    case 'OVER_COMPLETED': {
      if (job.ballSequence === null) return null;
      const ball = await prisma.ball.findUnique({
        where: { matchId_sequence: { matchId: job.matchId, sequence: job.ballSequence } },
        include: {
          striker: { select: { name: true } },
          bowler: { select: { name: true } },
          dismissedBatter: { select: { name: true } },
          innings: { include: { battingTeam: { select: { name: true } } } },
        },
      });
      if (!ball) return null;
      const score = await scoreAfterBall(prisma, ball.inningsId, ball.sequence);
      if (!score) return null;
      const team = ball.innings.battingTeam.name;
      const scoreLine = `${team} ${score.runs}/${score.wickets} after ${formatOvers(score.legalBalls)} overs`;
      const batter = ball.striker?.name ?? 'The batter';
      const bowler = ball.bowler?.name ?? 'the bowler';

      if (job.eventType === 'WICKET') {
        const dismissed = ball.dismissedBatter?.name ?? batter;
        const kind = (ball.wicketType ?? 'OUT').replace(/_/g, ' ').toLowerCase();
        return {
          title: `Wicket! ${match.title}`,
          body: `${bowler} dismisses ${dismissed} (${kind}). ${scoreLine}.`,
          url: matchUrl,
          tag: `ball:${match.id}:${ball.sequence}:WICKET`,
        };
      }
      if (job.eventType === 'BOUNDARY') {
        const isSix = ball.battingRuns === 6;
        return {
          title: `${isSix ? 'SIX' : 'FOUR'}! ${match.title}`,
          body: `${batter} hits a ${isSix ? 'six' : 'four'} off ${bowler}. ${scoreLine}.`,
          url: matchUrl,
          tag: `ball:${match.id}:${ball.sequence}:BOUNDARY`,
        };
      }
      // OVER_COMPLETED — sum the over's runs from persisted deliveries.
      const agg = await prisma.ball.aggregate({
        where: { inningsId: ball.inningsId, overNumber: ball.overNumber },
        _sum: { totalRuns: true },
      });
      return {
        title: `Over ${ball.overNumber} complete · ${match.title}`,
        body: `Over ${ball.overNumber} went for ${agg._sum.totalRuns ?? 0} runs. ${scoreLine}.`,
        url: matchUrl,
        tag: `over:${match.id}:${match.cycleNumber}:${ball.innings.inningsNumber}:${ball.overNumber}`,
      };
    }
    case 'MATCH_COMPLETED': {
      const cycleNumber = typeof data.cycle === 'number' ? data.cycle : match.cycleNumber;
      const cycle = await prisma.matchCycle.findUnique({
        where: { matchId_cycleNumber: { matchId: match.id, cycleNumber } },
      });
      if (!cycle?.result) return null;
      const first = await prisma.innings.findFirst({
        where: { matchId: match.id, cycleNumber, inningsNumber: 1 },
        include: { battingTeam: { select: { name: true } } },
      });
      const second = await prisma.innings.findFirst({
        where: { matchId: match.id, cycleNumber, inningsNumber: 2 },
        include: { battingTeam: { select: { name: true } } },
      });
      const firstScore = first
        ? `${first.battingTeam.name} ${first.totalRuns}/${first.wickets} (${formatOvers(first.legalBalls)})`
        : null;
      const secondScore = second
        ? `${second.battingTeam.name} ${second.totalRuns}/${second.wickets} (${formatOvers(second.legalBalls)})`
        : null;
      const resultText =
        cycle.result === 'TIE'
          ? 'The match was tied'
          : cycle.result === 'CHASING_WON'
            ? `${second?.battingTeam.name ?? 'The chasing side'} won`
            : `${first?.battingTeam.name ?? 'The defending side'} won`;
      return {
        title: `Match complete · ${match.title}`,
        body: `${resultText}${firstScore ? ` — ${firstScore}` : ''}${secondScore ? ` vs ${secondScore}` : ''}.`,
        url: matchUrl,
        tag: `match-complete:${match.id}:${cycleNumber}`,
      };
    }
    case 'INNINGS_SUMMARY': {
      const summary = typeof data.summary === 'string' ? data.summary : '';
      if (!summary) return null;
      return {
        title: `AI innings summary · ${match.title}`,
        body: summary.length > 220 ? `${summary.slice(0, 217)}…` : summary,
        url: matchUrl,
        tag: `summary:${match.id}:${String(data.inningsId ?? '')}`,
      };
    }
    case 'PREDICTION_SCORED': {
      const message = typeof data.message === 'string' ? data.message : '';
      if (!message) return null;
      return {
        title: `Prediction scored · ${match.title}`,
        body: message,
        url: '/predictions',
        tag: `prediction:${String(data.predictionId ?? '')}`,
      };
    }
  }
  return null;
}

/** Which preference flag gates each event type. */
const PREFERENCE_KEY: Record<
  NotificationEventType,
  'wickets' | 'boundaries' | 'overCompleted' | 'matchCompleted' | 'predictions' | 'summaries'
> = {
  WICKET: 'wickets',
  BOUNDARY: 'boundaries',
  OVER_COMPLETED: 'overCompleted',
  MATCH_COMPLETED: 'matchCompleted',
  PREDICTION_SCORED: 'predictions',
  INNINGS_SUMMARY: 'summaries',
};

interface SubscriberRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Finds the subscriptions eligible for a job: the target user (personal
 * events) or every subscriber of any user (broadcast), excluding anyone whose
 * master switch is off or whose preference for this event type is disabled.
 */
async function findEligibleSubscriptions(
  prisma: PrismaClient,
  job: { eventType: NotificationEventType; userId: string | null },
): Promise<SubscriberRow[]> {
  const prefKey = PREFERENCE_KEY[job.eventType];
  const users = await prisma.user.findMany({
    where: {
      ...(job.userId ? { id: job.userId } : {}),
      pushSubscriptions: { some: {} },
      role: 'FAN',
    },
    select: {
      pushSubscriptions: { select: { id: true, endpoint: true, p256dh: true, auth: true } },
      notificationPreference: true,
    },
  });
  const rows: SubscriberRow[] = [];
  for (const user of users) {
    const pref = user.notificationPreference;
    // Defaults mirror the schema defaults when no explicit preference row exists.
    const enabled = pref ? pref.enabled : true;
    const eventEnabled = pref
      ? pref[prefKey]
      : prefKey !== 'overCompleted' && prefKey !== 'summaries';
    if (!enabled || !eventEnabled) continue;
    rows.push(...user.pushSubscriptions);
  }
  return rows;
}

export interface DispatchResult {
  claimed: number;
  delivered: number;
  skipped: number;
  failed: number;
  retried: number;
  removedSubscriptions: number;
}

/**
 * One pass of the durable push-notification worker:
 *   1. Claims due PENDING jobs atomically (conditional update → PROCESSING).
 *   2. Resolves the message and eligible subscriptions from persisted rows.
 *   3. Sends through the push transport, removing expired subscriptions (404/410)
 *      and retrying transient failures with backoff.
 *
 * Never throws to the caller; failures are recorded on the job row.
 */
export async function processPendingNotifications(
  prisma: PrismaClient,
  options: { limit?: number; now?: Date } = {},
): Promise<DispatchResult> {
  const now = options.now ?? new Date();
  const result: DispatchResult = {
    claimed: 0,
    delivered: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    removedSubscriptions: 0,
  };
  const transport = await getPushTransport();
  const pushAvailable = isPushAvailable() && transport !== null;

  // Recover jobs stuck in PROCESSING (worker crash) after 60 seconds.
  await prisma.notificationJob.updateMany({
    where: { status: 'PROCESSING', updatedAt: { lt: new Date(now.getTime() - 60_000) } },
    data: { status: 'PENDING', nextAttemptAt: now },
  });

  const due = await prisma.notificationJob.findMany({
    where: {
      status: 'PENDING',
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    orderBy: { createdAt: 'asc' },
    take: options.limit ?? 20,
  });

  for (const job of due) {
    const claim = await prisma.notificationJob.updateMany({
      where: { id: job.id, status: 'PENDING' },
      data: { status: 'PROCESSING', attempts: { increment: 1 }, lastErrorCode: null },
    });
    if (claim.count !== 1) continue;
    result.claimed += 1;
    const attempts = job.attempts + 1;

    if (!pushAvailable || !transport) {
      // Push is not configured: don't leave jobs pending forever. When VAPID
      // keys are added later, new events are delivered normally.
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'SKIPPED', processedAt: now, lastErrorCode: 'PUSH_NOT_CONFIGURED' },
      });
      result.skipped += 1;
      incCounter('krikbuzz_notification_jobs_total', 'Push notification jobs by outcome', {
        outcome: 'skipped',
      });
      continue;
    }

    const payload = await buildPayload(prisma, job);
    if (!payload) {
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'SKIPPED', processedAt: now, lastErrorCode: 'PAYLOAD_UNAVAILABLE' },
      });
      result.skipped += 1;
      continue;
    }

    const subscriptions = await findEligibleSubscriptions(prisma, job);
    if (subscriptions.length === 0) {
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'SKIPPED', processedAt: now, lastErrorCode: 'NO_SUBSCRIBERS' },
      });
      result.skipped += 1;
      incCounter('krikbuzz_notification_jobs_total', 'Push notification jobs by outcome', {
        outcome: 'skipped',
      });
      continue;
    }

    const message = JSON.stringify(payload);
    let sent = 0;
    let transientFailures = 0;

    for (const sub of subscriptions) {
      const target: PushTarget = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await transport(target, message);
        sent += 1;
        incCounter('krikbuzz_push_notifications_sent_total', 'Push notifications delivered', {
          event_type: job.eventType,
        });
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { lastDeliveredAt: now, failureCount: 0, lastFailureAt: null },
        });
      } catch (err) {
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          // The browser dropped this subscription — remove it so we stop sending.
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
          result.removedSubscriptions += 1;
          incCounter(
            'krikbuzz_push_subscriptions_removed_total',
            'Expired push subscriptions removed',
            { reason: 'gone' },
          );
          continue;
        }
        transientFailures += 1;
        const failureCount = await prisma.pushSubscription
          .update({
            where: { id: sub.id },
            data: { failureCount: { increment: 1 }, lastFailureAt: now },
            select: { failureCount: true },
          })
          .then((row) => row.failureCount)
          .catch(() => 0);
        if (failureCount >= MAX_SUBSCRIPTION_FAILURES) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
          result.removedSubscriptions += 1;
          incCounter(
            'krikbuzz_push_subscriptions_removed_total',
            'Expired push subscriptions removed',
            { reason: 'repeated_failures' },
          );
        }
      }
    }

    if (transientFailures > 0 && attempts < MAX_ATTEMPTS) {
      // At-least-once delivery: the whole job is retried with backoff, so a
      // subscription that already succeeded may receive a duplicate.
      const delayMs = Math.min(2 ** attempts * 1000, 30_000);
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: {
          status: 'PENDING',
          nextAttemptAt: new Date(now.getTime() + delayMs),
          lastErrorCode: 'PUSH_DELIVERY_FAILED',
        },
      });
      result.retried += 1;
    } else if (transientFailures > 0 && sent === 0) {
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', processedAt: now, lastErrorCode: 'PUSH_DELIVERY_FAILED' },
      });
      result.failed += 1;
      incCounter('krikbuzz_notification_jobs_total', 'Push notification jobs by outcome', {
        outcome: 'failed',
      });
    } else if (sent > 0) {
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', processedAt: now, lastErrorCode: null },
      });
      result.delivered += 1;
      incCounter('krikbuzz_notification_jobs_total', 'Push notification jobs by outcome', {
        outcome: 'delivered',
      });
    } else {
      // Every subscription was expired/gone — nothing delivered, nothing to retry.
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: { status: 'SKIPPED', processedAt: now, lastErrorCode: 'NO_ACTIVE_SUBSCRIPTIONS' },
      });
      result.skipped += 1;
    }
  }

  return result;
}

export interface NotificationWorker {
  stop: () => void;
  runOnce: () => Promise<DispatchResult>;
}

/** Background worker polling the durable notification outbox. */
export function startNotificationWorker(
  prisma: PrismaClient,
  options: { intervalMs?: number } = {},
): NotificationWorker {
  const intervalMs = options.intervalMs ?? getPushConfig().workerIntervalMs;
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  const empty: DispatchResult = {
    claimed: 0,
    delivered: 0,
    skipped: 0,
    failed: 0,
    retried: 0,
    removedSubscriptions: 0,
  };

  const runOnce = async (): Promise<DispatchResult> => {
    if (running) return empty;
    running = true;
    try {
      const res = await processPendingNotifications(prisma);
      if (res.delivered > 0 || res.failed > 0 || res.removedSubscriptions > 0) {
        log.info(res, 'Notification worker pass complete');
      }
      return res;
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'Notification worker pass failed');
      return empty;
    } finally {
      running = false;
    }
  };

  const loop = () => {
    if (stopped) return;
    void runOnce().finally(() => {
      if (!stopped) {
        timer = setTimeout(loop, intervalMs);
        timer.unref?.();
      }
    });
  };
  timer = setTimeout(loop, 150);
  timer.unref?.();

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    runOnce,
  };
}
