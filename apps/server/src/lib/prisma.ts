import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { getEnv } from '../config/env.js';

let client: PrismaClient | null = null;

/**
 * Returns a singleton PrismaClient backed by the pg driver adapter
 * (Prisma 7 requires an adapter for PostgreSQL).
 */
export function getPrisma(): PrismaClient {
  if (!client) {
    const env = getEnv();
    const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });
    client = new PrismaClient({ adapter });
  }
  return client;
}

/** Creates a dedicated client for tests / scripts. */
export function createPrisma(databaseUrl: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}

export async function disconnectPrisma(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = null;
  }
}

export type Db = PrismaClient;
export type { Prisma } from '../generated/prisma/client.js';
