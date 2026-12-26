import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../apps/server/src/generated/prisma/client.js';
import { ensureDemoData } from '../apps/server/src/modules/simulator/demo-data.js';

/**
 * Seeds reference data (teams, players, the demo match shell) and, when
 * ADMIN_PASSWORD is set, provisions the admin account. Admin credentials are
 * never hardcoded — without ADMIN_PASSWORD no admin is created.
 */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

  try {
    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD ?? '';
    if (adminEmail && adminPassword) {
      if (adminPassword.length < 12) {
        throw new Error('ADMIN_PASSWORD must be at least 12 characters');
      }
      const passwordHash = await bcrypt.hash(adminPassword, 12);
      const existing = await prisma.user.findUnique({ where: { email: adminEmail } });
      if (existing) {
        await prisma.user.update({
          where: { email: adminEmail },
          data: {
            name: process.env.ADMIN_NAME ?? 'Krikbuzz Admin',
            passwordHash,
            role: 'ADMIN',
          },
        });
        console.log(`Updated admin account: ${adminEmail}`);
      } else {
        await prisma.user.create({
          data: {
            name: process.env.ADMIN_NAME ?? 'Krikbuzz Admin',
            email: adminEmail,
            passwordHash,
            role: 'ADMIN',
          },
        });
        console.log(`Created admin account: ${adminEmail}`);
      }
    } else {
      console.log('ADMIN_PASSWORD not set — skipping admin provisioning.');
    }

    // Demo teams, players and the demo match shell are seeded through the
    // shared idempotent helper so the simulator and seed stay in sync.
    const { matchId } = await ensureDemoData(prisma);
    console.log(`Demo data ready (match id: ${matchId}).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
