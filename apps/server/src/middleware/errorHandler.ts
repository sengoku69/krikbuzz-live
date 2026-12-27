import type { NextFunction, Request, Response } from 'express';
import { AppError, RateLimitedError } from '../utils/errors.js';
import { getLogger } from '../config/logger.js';

/** Global error handler — must be registered last. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;

  if (err instanceof AppError) {
    if (err instanceof RateLimitedError) {
      res.set('Retry-After', String(err.retryAfterSeconds));
    }
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
        ...(err instanceof RateLimitedError ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
      },
    });
    return;
  }

  // Body parser errors (malformed JSON) surface as SyntaxError with status 400.
  const maybeStatus = (err as { status?: number; type?: string } | null)?.status;
  if (maybeStatus === 400) {
    res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Malformed request body' } });
    return;
  }

  getLogger().error({ err, method: req.method, path: req.path }, 'Unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
}

/** 404 handler for unmatched routes. */
export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
  });
}
