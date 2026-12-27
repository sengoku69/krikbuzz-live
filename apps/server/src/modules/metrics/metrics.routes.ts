import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { getEnv } from '../../config/env.js';
import { getPrisma } from '../../lib/prisma.js';
import { renderMetrics } from '../../lib/metrics.js';
import { refreshOperationalGauges } from './operational-gauges.js';

export const metricsRouter = Router();

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * GET /api/metrics — Prometheus text exposition format (Phase 7).
 *
 * Disabled when METRICS_ENABLED=false. When METRICS_TOKEN is configured the
 * endpoint requires `Authorization: Bearer <METRICS_TOKEN>` (or `?token=`),
 * so it can be scraped by Prometheus without exposing operational metrics
 * publicly. Contains no secrets, user data or infrastructure addresses.
 */
metricsRouter.get('/', async (req, res) => {
  const env = getEnv();
  if (!env.METRICS_ENABLED) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Metrics are disabled' } });
    return;
  }
  if (env.METRICS_TOKEN) {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const query = typeof req.query.token === 'string' ? req.query.token : '';
    const provided = bearer || query;
    if (!provided || !tokenMatches(provided, env.METRICS_TOKEN)) {
      res.set('WWW-Authenticate', 'Bearer');
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Metrics token required' } });
      return;
    }
  }
  await refreshOperationalGauges(getPrisma());
  res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  res.status(200).send(renderMetrics());
});
