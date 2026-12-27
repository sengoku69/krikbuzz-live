import { Router } from 'express';
import type { ProfileResponse, UpdateProfileResponse } from '@krikbuzz/shared';
import { updateProfileSchema } from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { getPrisma } from '../../lib/prisma.js';
import { toPublicUser } from '../auth/auth.mapper.js';
import { signAccessToken } from '../auth/token.service.js';
import { setSessionCookie } from '../auth/auth.routes.js';
import { NotFoundError } from '../../utils/errors.js';
import { isPushAvailable } from '../notifications/notifications.config.js';

export const profileRouter = Router();

/**
 * GET /api/profile — authenticated. The signed-in user's account information,
 * real aggregate activity statistics and notification preferences. Never
 * returns password hashes or other private fields.
 */
profileRouter.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const prisma = getPrisma();
    const userId = req.user!.id;
    const [user, predictions, points, exact, chatMessages, pref, subscriptions] = await Promise.all(
      [
        prisma.user.findUnique({ where: { id: userId } }),
        prisma.prediction.count({ where: { userId } }),
        prisma.prediction.aggregate({ where: { userId }, _sum: { points: true } }),
        prisma.prediction.count({ where: { userId, points: 10 } }),
        prisma.chatMessage.count({ where: { userId } }),
        prisma.notificationPreference.findUnique({ where: { userId } }),
        prisma.pushSubscription.count({ where: { userId } }),
      ],
    );
    if (!user) throw new NotFoundError('Account not found');

    const body: ProfileResponse = {
      user: toPublicUser(user),
      stats: {
        predictions,
        points: points._sum.points ?? 0,
        exactPredictions: exact,
        chatMessages,
        joinedAt: user.createdAt.toISOString(),
      },
      preferences: pref
        ? {
            enabled: pref.enabled,
            wickets: pref.wickets,
            boundaries: pref.boundaries,
            overCompleted: pref.overCompleted,
            matchCompleted: pref.matchCompleted,
            predictions: pref.predictions,
            summaries: pref.summaries,
          }
        : {
            enabled: true,
            wickets: true,
            boundaries: true,
            overCompleted: false,
            matchCompleted: true,
            predictions: true,
            summaries: false,
          },
      push: {
        configured: isPushAvailable(),
        subscriptions,
      },
    };
    res.json(body);
  }),
);

/**
 * PATCH /api/profile — authenticated. Updates the display name and returns a
 * refreshed token (also set as the session cookie) so the UI and future
 * requests reflect the change immediately.
 */
profileRouter.patch(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(updateProfileSchema, req.body);
    const prisma = getPrisma();
    const user = await prisma.user
      .update({ where: { id: req.user!.id }, data: { name: input.name } })
      .catch(() => null);
    if (!user) throw new NotFoundError('Account not found');
    const publicUser = toPublicUser(user);
    const token = signAccessToken({
      sub: publicUser.id,
      role: publicUser.role,
      name: publicUser.name,
      email: publicUser.email,
    });
    setSessionCookie(res, token);
    const body: UpdateProfileResponse = { user: publicUser, token };
    res.json(body);
  }),
);
