import { Router } from 'express';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { asyncHandler } from '../../utils/http.js';
import { requireAdmin } from '../../middleware/auth.js';
import { getPrisma } from '../../lib/prisma.js';
import { simulatorStateForMatch } from '../simulator/simulator.state.js';
import { readSimulatorControl } from '../simulator/simulator.control.js';
import { getRealtimeHub } from '../../websocket/realtime.registry.js';
import { getAIProvider } from '../ai/ai.registry.js';
import { getPushConfig, isPushAvailable } from '../notifications/notifications.config.js';
import { getOperationalState } from '../../lib/operational-state.js';

export const adminRouter = Router();

/**
 * GET /api/admin/overview — ADMIN only.
 * Returns real counts, live simulator/match state, realtime/Redis dependency
 * health, commentary outbox health and AI provider status. Never fabricated.
 */
adminRouter.get(
  '/overview',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const prisma = getPrisma();
    const [
      users,
      fans,
      admins,
      matches,
      liveMatches,
      balls,
      predictions,
      chatMessages,
      demo,
      commentaryGroups,
      oldestOpenCommentary,
      latestFailedCommentary,
      latestCompletedCommentary,
      summaryGroups,
      notificationGroups,
      pushSubscriptions,
      latestFailedNotification,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'FAN' } }),
      prisma.user.count({ where: { role: 'ADMIN' } }),
      prisma.match.count(),
      prisma.match.count({ where: { status: 'LIVE' } }),
      prisma.ball.count(),
      prisma.prediction.count(),
      prisma.chatMessage.count(),
      prisma.match.findUnique({
        where: { id: DEMO_MATCH_ID },
        select: {
          id: true,
          status: true,
          cycleNumber: true,
          currentInnings: true,
          currentScore: true,
          wickets: true,
          legalBalls: true,
          sequence: true,
          lastBallAt: true,
          result: true,
        },
      }),
      prisma.commentary.groupBy({
        by: ['generationStatus'],
        _count: { _all: true },
      }),
      prisma.commentary.findFirst({
        where: { generationStatus: { in: ['PENDING', 'PROCESSING'] } },
        orderBy: { createdAt: 'asc' },
        select: {
          ballSequence: true,
          generationStatus: true,
          attempts: true,
          createdAt: true,
          lastErrorCode: true,
        },
      }),
      prisma.commentary.findFirst({
        where: { generationStatus: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        select: { ballSequence: true, attempts: true, lastErrorCode: true, updatedAt: true },
      }),
      prisma.commentary.findFirst({
        where: { generationStatus: 'COMPLETED' },
        orderBy: { processedAt: 'desc' },
        select: { ballSequence: true, processedAt: true },
      }),
      prisma.inningsSummary.groupBy({ by: ['generationStatus'], _count: { _all: true } }),
      prisma.notificationJob.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.pushSubscription.count(),
      prisma.notificationJob.findFirst({
        where: { status: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        select: { eventType: true, lastErrorCode: true, updatedAt: true },
      }),
    ]);

    const commentaryCounts = { pending: 0, processing: 0, completed: 0, failed: 0 };
    for (const group of commentaryGroups) {
      if (group.generationStatus === 'PENDING') commentaryCounts.pending = group._count._all;
      if (group.generationStatus === 'PROCESSING') commentaryCounts.processing = group._count._all;
      if (group.generationStatus === 'COMPLETED') commentaryCounts.completed = group._count._all;
      if (group.generationStatus === 'FAILED') commentaryCounts.failed = group._count._all;
    }

    const summaryCounts = { pending: 0, processing: 0, completed: 0, failed: 0 };
    for (const group of summaryGroups) {
      if (group.generationStatus === 'PENDING') summaryCounts.pending = group._count._all;
      if (group.generationStatus === 'PROCESSING') summaryCounts.processing = group._count._all;
      if (group.generationStatus === 'COMPLETED') summaryCounts.completed = group._count._all;
      if (group.generationStatus === 'FAILED') summaryCounts.failed = group._count._all;
    }
    const notificationCounts = { pending: 0, processing: 0, completed: 0, skipped: 0, failed: 0 };
    for (const group of notificationGroups) {
      if (group.status === 'PENDING') notificationCounts.pending = group._count._all;
      if (group.status === 'PROCESSING') notificationCounts.processing = group._count._all;
      if (group.status === 'COMPLETED') notificationCounts.completed = group._count._all;
      if (group.status === 'SKIPPED') notificationCounts.skipped = group._count._all;
      if (group.status === 'FAILED') notificationCounts.failed = group._count._all;
    }
    const pushConfig = getPushConfig();
    const workers = getOperationalState().workers;
    const simulatorControl = await readSimulatorControl(prisma).catch(() => null);

    const hub = getRealtimeHub();
    const hubStats = hub?.stats();
    const bus = hub?.bus ?? null;
    const provider = getAIProvider();

    res.json({
      overview: {
        users: { total: users, fans, admins },
        matches: { total: matches, live: liveMatches },
        events: { balls, predictions, chatMessages },
        realtime: {
          connectedClients: hubStats?.connectedClients ?? 0,
          subscribedClients: hubStats?.subscribedClients ?? 0,
          websocketEnabled: Boolean(hub),
          redisPublisherReady: bus ? bus.isPublisherReady() : false,
          redisSubscriberReady: bus ? bus.isSubscriberReady() : false,
          redisConnected: bus ? !bus.isDegraded() : false,
          degraded: hubStats?.degraded ?? true,
        },
        commentary: {
          counts: commentaryCounts,
          oldestOpen: oldestOpenCommentary
            ? {
                seq: oldestOpenCommentary.ballSequence,
                status: oldestOpenCommentary.generationStatus,
                attempts: oldestOpenCommentary.attempts,
                createdAt: oldestOpenCommentary.createdAt.toISOString(),
                lastErrorCode: oldestOpenCommentary.lastErrorCode,
              }
            : null,
          lastFailure: latestFailedCommentary
            ? {
                seq: latestFailedCommentary.ballSequence,
                attempts: latestFailedCommentary.attempts,
                errorCode: latestFailedCommentary.lastErrorCode,
                at: latestFailedCommentary.updatedAt.toISOString(),
              }
            : null,
          lastCompleted: latestCompletedCommentary
            ? {
                seq: latestCompletedCommentary.ballSequence,
                at: latestCompletedCommentary.processedAt?.toISOString() ?? null,
              }
            : null,
        },
        ai: {
          configured: Boolean(provider),
          provider: provider?.name ?? null,
          model: provider?.model ?? null,
        },
        summaries: { counts: summaryCounts },
        notifications: {
          pushConfigured: pushConfig.enabled,
          pushAvailable: isPushAvailable(),
          predictionResultsEnabled: pushConfig.predictionResults,
          subscriptions: pushSubscriptions,
          counts: notificationCounts,
          lastFailure: latestFailedNotification
            ? {
                eventType: latestFailedNotification.eventType,
                errorCode: latestFailedNotification.lastErrorCode,
                at: latestFailedNotification.updatedAt.toISOString(),
              }
            : null,
        },
        workers,
        demoMatch: demo
          ? {
              id: demo.id,
              status: demo.status,
              cycleNumber: demo.cycleNumber,
              currentInnings: demo.currentInnings,
              currentScore: demo.currentScore,
              wickets: demo.wickets,
              legalBalls: demo.legalBalls,
              sequence: demo.sequence,
              lastBallAt: demo.lastBallAt?.toISOString() ?? null,
              result: demo.result,
            }
          : null,
        simulator: demo ? simulatorStateForMatch(demo, simulatorControl) : null,
      },
    });
  }),
);
