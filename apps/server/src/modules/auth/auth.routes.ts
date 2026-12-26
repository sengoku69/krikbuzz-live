import { Router, type CookieOptions, type Response } from 'express';
import { loginSchema, signupSchema } from '@krikbuzz/shared';
import { getEnv } from '../../config/env.js';
import { asyncHandler, parseOrThrow } from '../../utils/http.js';
import { requireAuth } from '../../middleware/auth.js';
import { authRateLimiter } from '../../middleware/rateLimit.js';
import { login, signup } from './auth.service.js';
import { expiresInToMs } from './token.service.js';

function sessionCookieOptions(): CookieOptions {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.AUTH_COOKIE_SECURE,
    path: '/',
    maxAge: expiresInToMs(env.JWT_EXPIRES_IN),
  };
}

/** Sets the HttpOnly session cookie for browser clients. */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(getEnv().AUTH_COOKIE_NAME, token, sessionCookieOptions());
}

export function clearSessionCookie(res: Response): void {
  const env = getEnv();
  res.clearCookie(env.AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.AUTH_COOKIE_SECURE,
    path: '/',
  });
}

export const authRouter = Router();

authRouter.post(
  '/signup',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(signupSchema, req.body);
    const result = await signup(input);
    setSessionCookie(res, result.token);
    res.status(201).json(result);
  }),
);

authRouter.post(
  '/login',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const input = parseOrThrow(loginSchema, req.body);
    const result = await login(input);
    setSessionCookie(res, result.token);
    res.status(200).json(result);
  }),
);

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});
