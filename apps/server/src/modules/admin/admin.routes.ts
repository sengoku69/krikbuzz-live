import { Router } from 'express';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';
import { asyncHandler } from '../../utils/http.js';
import { requireAdmin } from '../../middleware/auth.js';
import { getPrisma } from '../../lib/prisma.js';
import { simulatorStateForMatch } from '../simulator/simulator.state.js';
import { getRealtimeHub } from '../../websocket/realtime.registry.js';

export const adminRouter = Router();

/**
 * GET /api/admin/overview — ADMIN only.
 * Returns real counts and live simulator/match state from the database.
 */
adminRouter.get(
  '/overview',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const prisma = getPrisma();
    const [users, fans, admins, matches, liveMatches, balls, predictions, chatMessages, demo] =
      await Promise.all([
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
      ]);

    const hub = getRealtimeHub();
    const hubStats = hub?.stats();
    const redisReady = hub ? !hub.bus.isDegraded() : false;

    res.json({
      overview: {
        users: { total: users, fans, admins },
        matches: { total: matches, live: liveMatches },
        events: { balls, predictions, chatMessages },
        realtime: {
          connectedClients: hubStats?.connectedClients ?? 0,
          subscribedClients: hubStats?.subscribedClients ?? 0,
          websocketEnabled: Boolean(hub),
          redisConnected: redisReady,
          degraded: hubStats?.degraded ?? true,
        },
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
        simulator: demo ? simulatorStateForMatch(demo) : null,
      },
    });
  }),
);
