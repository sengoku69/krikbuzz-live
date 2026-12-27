import { rateLimit } from 'express-rate-limit';
import type { Request, Response } from 'express';

/** Shared rate-limit response shape. */
function limitHandler(_req: Request, res: Response): void {
  res.status(429).json({
    error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
  });
}

/** General API limiter: generous for normal browsing and evaluator load. */
export const apiRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 3000,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitHandler,
});

/** Stricter limiter for credential endpoints to slow brute-force attempts. */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitHandler,
});

/** Prediction submission limiter: guards against rapid-fire spam per IP. */
export const predictionRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitHandler,
});
