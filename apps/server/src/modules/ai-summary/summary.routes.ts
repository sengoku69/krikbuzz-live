import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { listInningsSummaries } from './summary.service.js';

const summariesQuerySchema = z.object({
  cycle: z
    .string()
    .regex(/^\d+$/, 'cycle must be a positive integer')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 1_000_000, 'cycle is out of range')
    .optional(),
});

/** Mounted at /api/matches. */
export const summariesRouter = Router();

/**
 * GET /api/matches/:id/summaries?cycle=:n
 * Public: AI-generated summaries for completed innings of the match's current
 * cycle (or the given historical cycle). Numerical statistics are served
 * separately from verified match/innings data — the summary is clearly
 * labelled AI-generated in the UI.
 */
summariesRouter.get(
  '/:id/summaries',
  asyncHandler(async (req, res) => {
    const query = parseOrThrow(summariesQuerySchema, req.query);
    const result = await listInningsSummaries(String(req.params.id), query.cycle);
    res.json(result);
  }),
);
