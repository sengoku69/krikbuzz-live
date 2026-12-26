import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase, TEST_DATABASE_URL } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';

const execFileAsync = promisify(execFile);

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('prisma/seed.ts', () => {
  it('provisions an ADMIN when ADMIN_PASSWORD is set and never hardcodes a password', async () => {
    const result = await execFileAsync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
      env: {
        ...process.env,
        DATABASE_URL: TEST_DATABASE_URL,
        ADMIN_NAME: 'Test Admin',
        ADMIN_EMAIL: 'admin@test.local',
        ADMIN_PASSWORD: 'StrongAdminPass123!',
      },
      cwd: process.cwd(),
    });
    expect(result.stdout).toContain('Created admin account');

    const admin = await prisma.user.findUnique({ where: { email: 'admin@test.local' } });
    expect(admin?.role).toBe('ADMIN');
    expect(admin?.passwordHash).not.toBe('StrongAdminPass123!');
    expect(admin?.passwordHash.startsWith('$2')).toBe(true);
  });

  it('skips admin provisioning when ADMIN_PASSWORD is empty', async () => {
    const result = await execFileAsync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL, ADMIN_PASSWORD: '' },
      cwd: process.cwd(),
    });
    expect(result.stdout).toContain('skipping admin provisioning');
    expect(await prisma.user.count()).toBe(0);
  });

  it('creates the demo match shell idempotently', async () => {
    const env = { ...process.env, DATABASE_URL: TEST_DATABASE_URL, ADMIN_PASSWORD: '' };
    await execFileAsync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
      env,
      cwd: process.cwd(),
    });
    await execFileAsync(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
      env,
      cwd: process.cwd(),
    });

    const match = await prisma.match.findUnique({ where: { id: 'demo' } });
    expect(match?.title).toContain('Demo Match');
    expect(await prisma.match.count()).toBe(1);
    expect(await prisma.team.count()).toBe(4);
  });
});
