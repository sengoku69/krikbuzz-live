import { Router } from 'express';
import { createPredictionSchema } from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { predictionRateLimiter } from '../../middleware/rateLimit.js';
import { getPredictionState, submitPrediction } from './predictions.service.js';

/** Mounted at /api/matches. */
export const predictionsRouter = Router();

/**
 * GET /api/matches/:id/predictions — authenticated user's prediction state:
 * current window/target, own prediction history and statistics.
 */
predictionsRouter.get(
  '/:id/predictions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const state = await getPredictionState(req.user!.id, String(req.params.id));
    res.json(state);
  }),
);

/**
 * POST /api/matches/:id/predictions — FAN only.
 * Body: { "innings": 1, "over": 10, "bucket": "6-10" }
 */
predictionsRouter.post(
  '/:id/predictions',
  requireAuth,
  requireRole('FAN'),
  predictionRateLimiter,
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(createPredictionSchema, req.body);
    const prediction = await submitPrediction(req.user!.id, String(req.params.id), input);
    res.status(201).json({ prediction });
  }),
);
