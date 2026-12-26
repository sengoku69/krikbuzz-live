import { Router } from 'express';
import { getPrisma } from '../../lib/prisma.js';

export const healthRouter = Router();

/**
 * GET /api/health
 * Assignment contract: exactly `{ "status": "ok" }`.
 */
healthRouter.get('/', async (_req, res) => {
  let database: 'ok' | 'unavailable' = 'ok';
  try {
    await getPrisma().$queryRaw`SELECT 1`;
  } catch {
    database = 'unavailable';
  }
  if (database === 'unavailable') {
    res.status(503).json({ status: 'error' });
    return;
  }
  res.status(200).json({ status: 'ok' });
});
