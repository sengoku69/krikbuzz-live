import type { PublicUser } from '@krikbuzz/shared';
import type { User } from '../../generated/prisma/client.js';

/** Strips secrets (passwordHash) from a User row. Never return the raw row. */
export function toPublicUser(user: Pick<User, 'id' | 'name' | 'email' | 'role'>): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}
