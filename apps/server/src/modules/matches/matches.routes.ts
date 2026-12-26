import { Router } from 'express';
import { asyncHandler } from '../../utils/http.js';
import { getMatchById, listMatches } from './matches.service.js';

export const matchesRouter = Router();

/** GET /api/matches — public list of matches. */
matchesRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const matches = await listMatches();
    res.json({ matches });
  }),
);

/** GET /api/matches/:id — public match detail. */
matchesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const match = await getMatchById(String(req.params.id));
    res.json({ match });
  }),
);
