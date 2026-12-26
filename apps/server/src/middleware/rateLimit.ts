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
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitHandler,
});

/** Stricter limiter for credential endpoints to slow brute-force attempts. */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: limitHandler,
});
