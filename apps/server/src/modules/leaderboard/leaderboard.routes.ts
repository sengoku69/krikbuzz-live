import { Router } from 'express';
import { asyncHandler } from '../../utils/http.js';
import { getLeaderboard } from './leaderboard.service.js';

/** Mounted at /api/matches. */
export const leaderboardRouter = Router();

/**
 * GET /api/matches/:id/leaderboard — public, database-derived leaderboard
 * aggregated across all innings and cycles of the match.
 */
leaderboardRouter.get(
  '/:id/leaderboard',
  asyncHandler(async (req, res) => {
    const result = await getLeaderboard(String(req.params.id));
    res.json(result);
  }),
);
