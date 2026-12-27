import { Router } from 'express';
import { createChatMessageSchema } from '@krikbuzz/shared';
import { z } from 'zod';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { listChatMessages, submitChatMessage } from './chat.service.js';

const chatHistoryQuerySchema = z.object({
  before: z.string().min(1).max(64).optional(),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 100, 'limit must be between 1 and 100')
    .optional()
    .default(50),
});

/** Mounted at /api/matches. */
export const chatRouter = Router();

/**
 * GET /api/matches/:id/chat?before=<messageId>&limit=50
 * Public approved chat history (newest first, cursor paginated).
 */
chatRouter.get(
  '/:id/chat',
  asyncHandler(async (req, res) => {
    const query = parseOrThrow(chatHistoryQuerySchema, req.query);
    const result = await listChatMessages(String(req.params.id), {
      before: query.before,
      limit: query.limit,
    });
    res.json(result);
  }),
);

/**
 * POST /api/matches/:id/chat — FAN only.
 * Body: { "message": "What a fantastic six!" }
 */
chatRouter.post(
  '/:id/chat',
  requireAuth,
  requireRole('FAN'),
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(createChatMessageSchema, req.body);
    const message = await submitChatMessage(
      { id: req.user!.id, name: req.user!.name },
      String(req.params.id),
      input,
    );
    res.status(201).json({ message });
  }),
);
