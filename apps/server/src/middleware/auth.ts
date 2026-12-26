import type { NextFunction, Request, Response } from 'express';
import type { JwtPayload } from 'jsonwebtoken';
import type { Role } from '@krikbuzz/shared';
import { getEnv } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { verifyAccessToken } from '../modules/auth/token.service.js';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      authMethod?: 'bearer' | 'cookie';
    }
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

function extractCookie(req: Request): string | null {
  const env = getEnv();
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return cookies?.[env.AUTH_COOKIE_NAME] ?? null;
}

/**
 * Populates `req.user` when a valid Bearer token (or session cookie) is
 * present. Does not reject anonymous requests — use `requireAuth` for that.
 */
export function attachUser(req: Request, _res: Response, next: NextFunction): void {
  const bearer = extractBearer(req);
  const cookie = bearer ? null : extractCookie(req);
  const token = bearer ?? cookie;
  if (!token) return next();

  try {
    const payload = verifyAccessToken(token) as JwtPayload & {
      sub?: string;
      role?: Role;
      name?: string;
      email?: string;
    };
    if (!payload.sub || !payload.role) return next();
    req.user = {
      id: payload.sub,
      name: payload.name ?? '',
      email: payload.email ?? '',
      role: payload.role,
    };
    req.authMethod = bearer ? 'bearer' : 'cookie';
  } catch {
    // Invalid / expired tokens are treated as anonymous here; requireAuth rejects.
  }
  next();
}

/** Rejects requests without a valid authenticated user. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(new UnauthorizedError('Authentication required'));
  next();
}

/** Requires the authenticated user to have one of the given roles. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(new UnauthorizedError('Authentication required'));
    if (!roles.includes(req.user.role)) {
      return next(new ForbiddenError('You do not have permission to perform this action'));
    }
    next();
  };
}

export const requireAdmin = requireRole('ADMIN');
