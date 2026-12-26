import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { AppError } from '../../utils/errors.js';

/**
 * Assignment endpoints reserved for later phases. They are registered on the
 * real paths so the contract is fixed, and they honestly report 501 until
 * their phase is implemented (never faking functionality).
 *
 * Implemented in Phase 2 and moved out of this router:
 *   GET  /api/matches/:id/balls?since=:seq   (matches.routes.ts)
 *   POST /api/matches/:id/simulate           (simulate.routes.ts)
 */
function notImplemented(feature: string, phase: string) {
  return (): never => {
    throw new AppError(
      501,
      'NOT_IMPLEMENTED',
      `${feature} is planned for ${phase} and is not available yet.`,
    );
  };
}

/** Mounted at /api/matches. */
export const matchFutureRouter = Router();

/** POST /api/matches/:id/predictions — Phase 4 (authenticated fans). */
matchFutureRouter.post(
  '/:id/predictions',
  requireAuth,
  notImplemented('Over predictions', 'Phase 4'),
);

/** GET /api/matches/:id/leaderboard — Phase 4. */
matchFutureRouter.get('/:id/leaderboard', notImplemented('Leaderboard', 'Phase 4'));

/** POST /api/matches/:id/chat — Phase 5 (authenticated fans). */
matchFutureRouter.post('/:id/chat', requireAuth, notImplemented('Fan chat', 'Phase 5'));

/** POST /api/matches/:id/ask — Phase 5. */
matchFutureRouter.post('/:id/ask', notImplemented('Ask the Match', 'Phase 5'));
