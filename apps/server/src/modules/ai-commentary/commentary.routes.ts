import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { listCompletedCommentary } from './commentary.service.js';

const commentaryQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 200, 'limit must be between 1 and 200')
    .optional()
    .default(50),
});

/** Mounted at /api/matches. */
export const commentaryRouter = Router();

/**
 * GET /api/matches/:id/commentary?limit=50
 * Public: latest completed AI commentary lines (ascending by ball sequence).
 */
commentaryRouter.get(
  '/:id/commentary',
  asyncHandler(async (req, res) => {
    const query = parseOrThrow(commentaryQuerySchema, req.query);
    const result = await listCompletedCommentary(String(req.params.id), query.limit);
    res.json(result);
  }),
);
