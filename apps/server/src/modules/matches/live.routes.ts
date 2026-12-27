import { Router } from 'express';
import { ballsQuerySchema, simulateSchema, type SimulateAction } from '@krikbuzz/shared';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireRole } from '../../middleware/auth.js';
import { getPrisma } from '../../lib/prisma.js';
import { getSimulatorService } from '../simulator/simulator.registry.js';
import { executeRemoteSimulatorAction } from '../simulator/simulator.remote.js';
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
    const matchId = String(req.params.id);
    // In the split production topology the simulator runs in the dedicated
    // worker process; fall back to the shared PostgreSQL control row.
    const result = simulator
      ? await simulator.execute(matchId, action as SimulateAction)
      : await executeRemoteSimulatorAction(getPrisma(), matchId, action as SimulateAction);
    res.json(result);
  }),
);
