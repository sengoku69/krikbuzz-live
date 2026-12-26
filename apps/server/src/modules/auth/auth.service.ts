import type { AuthResponse, LoginInput, SignupInput } from '@krikbuzz/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { getPrisma } from '../../lib/prisma.js';
import { ConflictError, UnauthorizedError } from '../../utils/errors.js';
import { toPublicUser } from './auth.mapper.js';
import { hashPassword, verifyPassword } from './password.service.js';
import { signAccessToken } from './token.service.js';

/**
 * Registers a new FAN account. The role is hard-coded to FAN so that no
 * request payload can ever elevate privileges.
 */
export async function signup(input: SignupInput): Promise<AuthResponse> {
  const prisma = getPrisma();
  const passwordHash = await hashPassword(input.password);

  try {
    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: 'FAN',
      },
    });
    const publicUser = toPublicUser(user);
    return {
      token: signAccessToken({
        sub: publicUser.id,
        role: publicUser.role,
        name: publicUser.name,
        email: publicUser.email,
      }),
      user: publicUser,
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictError('An account with this email already exists');
    }
    throw err;
  }
}

/** Verifies credentials and returns a fresh token. Uses a uniform error for both cases. */
export async function login(input: LoginInput): Promise<AuthResponse> {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) throw new UnauthorizedError('Invalid email or password');

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) throw new UnauthorizedError('Invalid email or password');

  const publicUser = toPublicUser(user);
  return {
    token: signAccessToken({
      sub: publicUser.id,
      role: publicUser.role,
      name: publicUser.name,
      email: publicUser.email,
    }),
    user: publicUser,
  };
}
