import { Router } from 'express';
import { ballsQuerySchema, simulateSchema, type SimulateAction } from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireRole } from '../../middleware/auth.js';
import { getSimulatorService } from '../simulator/simulator.registry.js';
import { ServiceUnavailableError } from '../../utils/errors.js';
import { listBalls } from './balls.service.js';

/** Mounted at /api/matches (before the public match routes). */
export const liveMatchRouter = Router();

/**
 * GET /api/matches/:id/balls?since=:seq&limit=:n
 * Public. Returns committed balls with sequence > since in ascending order.
 */
liveMatchRouter.get(
  '/:id/balls',
  asyncHandler(async (req, res) => {
    const query = parseOrThrow(ballsQuerySchema, req.query);
    const result = await listBalls(String(req.params.id), {
      since: query.since,
      limit: query.limit,
    });
    res.json(result);
  }),
);

/**
 * POST /api/matches/:id/simulate — ADMIN only.
 * Body: { "action": "step" | "pause" | "resume" | "status" }
 */
liveMatchRouter.post(
  '/:id/simulate',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const { action } = parseOrThrow(simulateSchema, req.body);
    const simulator = getSimulatorService();
    if (!simulator) {
      throw new ServiceUnavailableError('Simulator is not available in this process');
    }
    const result = await simulator.execute(String(req.params.id), action as SimulateAction);
    res.json(result);
  }),
);
