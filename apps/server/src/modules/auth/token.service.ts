import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Role } from '@krikbuzz/shared';
import { getEnv } from '../../config/env.js';

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  name: string;
  email: string;
}

/** Signs a short-lived access token. */
export function signAccessToken(payload: AccessTokenPayload): string {
  const env = getEnv();
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    issuer: 'krikbuzz-live',
    audience: 'krikbuzz-web',
  };
  return jwt.sign(
    { role: payload.role, name: payload.name, email: payload.email },
    env.JWT_SECRET,
    {
      ...options,
      subject: payload.sub,
    },
  );
}

/** Verifies a token and returns its payload; throws on invalid/expired tokens. */
export function verifyAccessToken(token: string): AccessTokenPayload & jwt.JwtPayload {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    issuer: 'krikbuzz-live',
    audience: 'krikbuzz-web',
  });
  if (typeof decoded === 'string') throw new Error('Invalid token payload');
  return decoded as AccessTokenPayload & jwt.JwtPayload;
}

/** Converts a JWT expiresIn string such as "7d" to milliseconds (for cookie maxAge). */
export function expiresInToMs(expiresIn: string): number {
  const match = /^(\d+)([smhd])$/.exec(expiresIn.trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2];
  const factor =
    unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return value * factor;
}
