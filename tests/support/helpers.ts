import { createApp } from '../../apps/server/src/app.js';
import { loadEnv, setEnvForTests, type Env } from '../../apps/server/src/config/env.js';
import { createPrisma } from '../../apps/server/src/lib/prisma.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { TEST_DATABASE_URL } from './test-database.js';

export { TEST_DATABASE_URL };

export function testEnv(): Env {
  return loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    JWT_SECRET: 'test-secret-that-is-at-least-32-characters-long',
    JWT_EXPIRES_IN: '1h',
    DATABASE_URL: TEST_DATABASE_URL,
    CORS_ORIGINS: 'http://localhost:3000',
  } as NodeJS.ProcessEnv);
}

export function configureTestEnv(): Env {
  const env = testEnv();
  setEnvForTests(env);
  return env;
}

export function createTestApp() {
  const env = configureTestEnv();
  return { app: createApp(env), env };
}

export function createTestPrisma(): PrismaClient {
  return createPrisma(TEST_DATABASE_URL);
}

/** Deletes all rows in dependency order. */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.simulatorState.deleteMany();
  await prisma.notificationJob.deleteMany();
  await prisma.pushSubscription.deleteMany();
  await prisma.notificationPreference.deleteMany();
  await prisma.inningsSummary.deleteMany();
  await prisma.commentary.deleteMany();
  await prisma.ball.deleteMany();
  await prisma.innings.deleteMany();
  await prisma.prediction.deleteMany();
  await prisma.chatMessage.deleteMany();
  await prisma.match.deleteMany();
  await prisma.player.deleteMany();
  await prisma.team.deleteMany();
  await prisma.user.deleteMany();
}
