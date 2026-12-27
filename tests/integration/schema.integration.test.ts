import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetDatabase } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';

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

async function createTeamsAndMatch() {
  const home = await prisma.team.create({
    data: { name: 'Mumbai Strikers', shortName: 'MUM', primaryColor: '#54B8E8' },
  });
  const away = await prisma.team.create({
    data: { name: 'Chennai Chargers', shortName: 'CHE', primaryColor: '#F59E0B' },
  });
  const match = await prisma.match.create({
    data: { id: 'demo', title: 'Demo Match', homeTeamId: home.id, awayTeamId: away.id },
  });
  const innings = await prisma.innings.create({
    data: {
      matchId: match.id,
      inningsNumber: 1,
      battingTeamId: home.id,
      bowlingTeamId: away.id,
    },
  });
  return { home, away, match, innings };
}

describe('database constraints', () => {
  it('enforces unique email on User', async () => {
    await prisma.user.create({
      data: { name: 'A', email: 'dup@example.com', passwordHash: 'x' },
    });
    await expect(
      prisma.user.create({ data: { name: 'B', email: 'dup@example.com', passwordHash: 'y' } }),
    ).rejects.toThrow();
  });

  it('enforces unique (matchId, sequence) on Ball', async () => {
    const { match, innings } = await createTeamsAndMatch();
    await prisma.ball.create({
      data: {
        matchId: match.id,
        inningsId: innings.id,
        sequence: 1,
        overNumber: 1,
        deliveryNumber: 1,
      },
    });
    await expect(
      prisma.ball.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          sequence: 1,
          overNumber: 1,
          deliveryNumber: 2,
        },
      }),
    ).rejects.toThrow();
  });

  it('enforces one prediction per user per innings per over', async () => {
    const { match, innings } = await createTeamsAndMatch();
    const user = await prisma.user.create({
      data: { name: 'Fan', email: 'fan@example.com', passwordHash: 'x' },
    });
    await prisma.prediction.create({
      data: {
        matchId: match.id,
        inningsId: innings.id,
        userId: user.id,
        inningsNumber: 1,
        overNumber: 3,
        bucket: 'SIX_TO_TEN',
      },
    });
    await expect(
      prisma.prediction.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          userId: user.id,
          inningsNumber: 1,
          overNumber: 3,
          bucket: 'ZERO_TO_FIVE',
        },
      }),
    ).rejects.toThrow();

    // A different over is allowed.
    await expect(
      prisma.prediction.create({
        data: {
          matchId: match.id,
          inningsId: innings.id,
          userId: user.id,
          inningsNumber: 1,
          overNumber: 4,
          bucket: 'ELEVEN_PLUS',
        },
      }),
    ).resolves.toBeTruthy();
  });

  it('cascades match deletion to innings, balls, predictions, chat and commentary', async () => {
    const { match, innings } = await createTeamsAndMatch();
    const user = await prisma.user.create({
      data: { name: 'Fan', email: 'fan@example.com', passwordHash: 'x' },
    });
    const ball = await prisma.ball.create({
      data: {
        matchId: match.id,
        inningsId: innings.id,
        sequence: 1,
        overNumber: 1,
        deliveryNumber: 1,
      },
    });
    await prisma.commentary.create({
      data: { matchId: match.id, ballSequence: ball.sequence, text: 'First ball!' },
    });
    await prisma.prediction.create({
      data: {
        matchId: match.id,
        userId: user.id,
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'ZERO_TO_FIVE',
      },
    });
    await prisma.chatMessage.create({
      data: { matchId: match.id, userId: user.id, message: 'Go team!' },
    });

    await prisma.match.delete({ where: { id: match.id } });

    expect(await prisma.ball.count()).toBe(0);
    expect(await prisma.innings.count()).toBe(0);
    expect(await prisma.prediction.count()).toBe(0);
    expect(await prisma.chatMessage.count()).toBe(0);
    expect(await prisma.commentary.count()).toBe(0);
    // User survives match deletion.
    expect(await prisma.user.count()).toBe(1);
  });

  it('restricts deleting a team that is referenced by a match', async () => {
    const { home } = await createTeamsAndMatch();
    await expect(prisma.team.delete({ where: { id: home.id } })).rejects.toThrow();
  });

  it('supports the over-prediction unique key across innings', async () => {
    const { match } = await createTeamsAndMatch();
    const user = await prisma.user.create({
      data: { name: 'Fan', email: 'fan@example.com', passwordHash: 'x' },
    });
    await prisma.prediction.create({
      data: {
        matchId: match.id,
        userId: user.id,
        inningsNumber: 1,
        overNumber: 1,
        bucket: 'ZERO_TO_FIVE',
      },
    });
    await expect(
      prisma.prediction.create({
        data: {
          matchId: match.id,
          userId: user.id,
          inningsNumber: 2,
          overNumber: 1,
          bucket: 'ZERO_TO_FIVE',
        },
      }),
    ).resolves.toBeTruthy();
  });
});
