import { Router } from 'express';
import {
  notificationPreferencesSchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  type NotificationPreferences,
  type PushConfigResponse,
} from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { getPrisma } from '../../lib/prisma.js';
import { incCounter } from '../../lib/metrics.js';
import { NotFoundError } from '../../utils/errors.js';
import { getPushConfig, isPushAvailable } from './notifications.config.js';
import { enqueueNotification } from './notifications.service.js';

export const pushRouter = Router();

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: true,
  wickets: true,
  boundaries: true,
  overCompleted: false,
  matchCompleted: true,
  predictions: true,
  summaries: false,
};

function toPreferences(
  row: {
    enabled: boolean;
    wickets: boolean;
    boundaries: boolean;
    overCompleted: boolean;
    matchCompleted: boolean;
    predictions: boolean;
    summaries: boolean;
  } | null,
): NotificationPreferences {
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    enabled: row.enabled,
    wickets: row.wickets,
    boundaries: row.boundaries,
    overCompleted: row.overCompleted,
    matchCompleted: row.matchCompleted,
    predictions: row.predictions,
    summaries: row.summaries,
  };
}

/**
 * GET /api/push/config — public.
 * Returns whether Web Push is configured and the VAPID application server key
 * (public by design). Never exposes the private key.
 */
pushRouter.get('/config', (_req, res) => {
  const config = getPushConfig();
  const body: PushConfigResponse = {
    enabled: config.enabled,
    publicKey: config.enabled ? config.publicKey : null,
  };
  res.json(body);
});

/**
 * POST /api/push/subscribe — FAN only.
 * Registers (or refreshes) the browser's Web Push subscription for the
 * signed-in fan. Consent is explicit: the browser only produces a subscription
 * after the fan grants notification permission.
 */
pushRouter.post(
  '/subscribe',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(pushSubscribeSchema, req.body);
    const prisma = getPrisma();
    const userId = req.user!.id;
    const { endpoint, keys } = input.subscription;
    const userAgent = input.userAgent?.slice(0, 300) ?? null;

    const existing = await prisma.pushSubscription.findUnique({ where: { endpoint } });
    if (existing && existing.userId !== userId) {
      incCounter(
        'krikbuzz_push_subscriptions_reassigned_total',
        'Push subscriptions moved to a new owner',
      );
    }
    const row = await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent, failureCount: 0 },
      create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent },
    });
    incCounter('krikbuzz_push_subscriptions_registered_total', 'Push subscriptions registered');

    res.status(201).json({
      subscription: { id: row.id, endpoint: row.endpoint, createdAt: row.createdAt.toISOString() },
      pushConfigured: isPushAvailable(),
    });
  }),
);

/**
 * POST /api/push/unsubscribe — FAN only.
 * Removes the subscription matching `endpoint` for the signed-in fan. Always
 * 204 so unsubscribing an already-removed endpoint is idempotent.
 */
pushRouter.post(
  '/unsubscribe',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(pushUnsubscribeSchema, req.body);
    const prisma = getPrisma();
    const result = await prisma.pushSubscription.deleteMany({
      where: { endpoint: input.endpoint, userId: req.user!.id },
    });
    if (result.count > 0) {
      incCounter(
        'krikbuzz_push_subscriptions_removed_total',
        'Expired push subscriptions removed',
        {
          reason: 'user_unsubscribed',
        },
      );
    }
    res.status(204).end();
  }),
);

/**
 * GET /api/push/preferences — FAN only. Returns the fan's notification preferences.
 */
pushRouter.get(
  '/preferences',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const prisma = getPrisma();
    const row = await prisma.notificationPreference.findUnique({
      where: { userId: req.user!.id },
    });
    const subscriptions = await prisma.pushSubscription.count({ where: { userId: req.user!.id } });
    res.json({
      preferences: toPreferences(row),
      subscriptions,
      pushConfigured: isPushAvailable(),
    });
  }),
);

/**
 * PUT /api/push/preferences — FAN only. Partial update of notification
 * preferences (e.g. `{ "wickets": false }`).
 */
pushRouter.put(
  '/preferences',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(notificationPreferencesSchema, req.body);
    const prisma = getPrisma();
    const userId = req.user!.id;
    const row = await prisma.notificationPreference.upsert({
      where: { userId },
      update: input,
      create: { userId, ...DEFAULT_PREFERENCES, ...input },
    });
    res.json({ preferences: toPreferences(row) });
  }),
);

/**
 * POST /api/push/test — FAN only. Enqueues a test notification to the fan's
 * own subscriptions (dispatched by the background worker).
 */
pushRouter.post(
  '/test',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const prisma = getPrisma();
    const userId = req.user!.id;
    const count = await prisma.pushSubscription.count({ where: { userId } });
    if (count === 0) {
      throw new NotFoundError(
        'No push subscription is registered for this account on this device.',
      );
    }
    const dedupeKey = `test:${userId}:${Date.now()}`;
    await enqueueNotification(prisma, {
      eventType: 'PREDICTION_SCORED',
      matchId: 'demo',
      userId,
      dedupeKey,
      payload: {
        predictionId: dedupeKey,
        message: 'Test notification from Krikbuzz Live — match alerts are working on this device.',
      },
    });
    res.status(202).json({ queued: true, subscriptions: count });
  }),
);
