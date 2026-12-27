import { Router } from 'express';
import { askMatchSchema } from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { askMatch } from './ask.service.js';

/** Mounted at /api/matches. */
export const askRouter = Router();

/**
 * POST /api/matches/:id/ask — FAN only.
 * Body: { "question": "Who is the current top scorer?" }
 * Response: { matchId, question, answer, grounded, sources }
 */
askRouter.post(
  '/:id/ask',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(askMatchSchema, req.body);
    const result = await askMatch(req.user!.id, String(req.params.id), input);
    res.json(result);
  }),
);
