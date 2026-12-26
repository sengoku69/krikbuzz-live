import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import {
  TEST_DATABASE_URL,
  configureTestEnv,
  createTestApp,
  createTestPrisma,
  resetDatabase,
} from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';
import type { DeliveryInput } from '@krikbuzz/shared';

let app: Express;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app } = createTestApp());
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const normal = (battingRuns: number, extra: Partial<DeliveryInput> = {}): DeliveryInput => ({
  kind: 'NORMAL',
  battingRuns,
  ...extra,
});

async function deliver(delivery: DeliveryInput) {
  return processDelivery(prisma, { matchId: 'demo', delivery });
}

async function tokenFor(role: 'FAN' | 'ADMIN', email: string): Promise<string> {
  const env = configureTestEnv();
  const user = await prisma.user.create({
    data: { name: role, email, passwordHash: 'x', role },
  });
  return jwt.sign({ role: user.role, name: user.name, email: user.email }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: '1h',
    issuer: 'krikbuzz-live',
    audience: 'krikbuzz-web',
  });
}

describe('ball history API — GET /api/matches/:id/balls', () => {
  it('returns an empty list for a fresh match', async () => {
    const res = await request(app).get('/api/matches/demo/balls');
    expect(res.status).toBe(200);
    expect(res.body.balls).toEqual([]);
    expect(res.body.lastSequence).toBe(0);
    expect(res.body.hasMore).toBe(false);
  });

  it('returns all balls for since=0 in ascending sequence order', async () => {
    await deliver(normal(1));
    await deliver(normal(4));
    await deliver({ kind: 'WIDE', battingRuns: 0 });
    await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));

    const res = await request(app).get('/api/matches/demo/balls?since=0');
    expect(res.status).toBe(200);
    expect(res.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([1, 2, 3, 4]);
    expect(res.body.balls.map((b: { label: string }) => b.label)).toEqual(['1', '4', 'wd', 'W']);
    expect(res.body.lastSequence).toBe(4);
    // Contract fields
    expect(res.body.balls[1]).toMatchObject({
      sequence: 2,
      overNumber: 1,
      deliveryNumber: 2,
      battingRuns: 4,
      extras: 0,
      totalRuns: 4,
      isLegal: true,
    });
  });

  it('returns only balls with sequence greater than since', async () => {
    for (let i = 0; i < 5; i += 1) await deliver(normal(i % 4));

    const res = await request(app).get('/api/matches/demo/balls?since=2');
    expect(res.status).toBe(200);
    expect(res.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([3, 4, 5]);
  });

  it('returns an empty array when since is at or beyond the latest ball', async () => {
    await deliver(normal(1));
    await deliver(normal(2));

    const atLatest = await request(app).get('/api/matches/demo/balls?since=2');
    expect(atLatest.status).toBe(200);
    expect(atLatest.body.balls).toEqual([]);
    expect(atLatest.body.lastSequence).toBe(2);

    const beyond = await request(app).get('/api/matches/demo/balls?since=99');
    expect(beyond.status).toBe(200);
    expect(beyond.body.balls).toEqual([]);
    expect(beyond.body.lastSequence).toBe(99);
  });

  it('defaults since to 0 when omitted', async () => {
    await deliver(normal(1));
    const res = await request(app).get('/api/matches/demo/balls');
    expect(res.body.balls).toHaveLength(1);
    expect(res.body.balls[0].sequence).toBe(1);
  });

  it('rejects negative, non-integer and malformed since values', async () => {
    for (const bad of ['-1', '1.5', 'abc', '', '1e3']) {
      const res = await request(app).get(
        `/api/matches/demo/balls?since=${encodeURIComponent(bad)}`,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('returns 404 for an unknown match', async () => {
    const res = await request(app).get('/api/matches/no-such-match/balls');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('never returns duplicate or out-of-order events and respects limit', async () => {
    for (let i = 0; i < 10; i += 1) await deliver(normal(1));

    const page1 = await request(app).get('/api/matches/demo/balls?since=0&limit=4');
    expect(page1.status).toBe(200);
    expect(page1.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([1, 2, 3, 4]);
    expect(page1.body.hasMore).toBe(true);

    const page2 = await request(app).get(
      `/api/matches/demo/balls?since=${page1.body.lastSequence}&limit=4`,
    );
    expect(page2.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([5, 6, 7, 8]);
    expect(page2.body.hasMore).toBe(true);

    const page3 = await request(app).get(
      `/api/matches/demo/balls?since=${page2.body.lastSequence}&limit=4`,
    );
    expect(page3.body.balls.map((b: { sequence: number }) => b.sequence)).toEqual([9, 10]);
    expect(page3.body.hasMore).toBe(false);

    const all = await request(app).get('/api/matches/demo/balls?since=0');
    const seqs = all.body.balls.map((b: { sequence: number }) => b.sequence);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('is public (no auth required)', async () => {
    await deliver(normal(4));
    const res = await request(app).get('/api/matches/demo/balls?since=0');
    expect(res.status).toBe(200);
    expect(res.body.balls).toHaveLength(1);
  });
});

describe('simulate API authorization — POST /api/matches/:id/simulate', () => {
  it('returns 401 for unauthenticated requests', async () => {
    const res = await request(app).post('/api/matches/demo/simulate').send({ action: 'step' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 403 for FAN users', async () => {
    const token = await tokenFor('FAN', 'fan@example.com');
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'step' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects invalid actions for ADMIN with 400', async () => {
    const token = await tokenFor('ADMIN', 'admin@example.com');
    for (const body of [{ action: 'explode' }, {}, { action: 1 }, { action: null }]) {
      const res = await request(app)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('returns 503 for ADMIN when no simulator is registered in this process', async () => {
    const token = await tokenFor('ADMIN', 'admin@example.com');
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'status' });
    expect(res.status).toBe(503);
  });
});

describe('GET /api/matches — Phase 2 fields', () => {
  it('returns cycle, result, simulator and recentBalls for the demo match', async () => {
    await deliver(normal(4));
    await deliver(normal(1));
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    const demo = res.body.matches.find((m: { id: string }) => m.id === 'demo');
    expect(demo.status).toBe('LIVE');
    expect(demo.cycleNumber).toBe(1);
    expect(demo.currentScore).toBe(5);
    expect(demo.sequence).toBe(2);
    expect(demo.simulator).toMatchObject({ running: false, paused: false, intervalMs: 3000 });
    expect(demo.recentBalls.map((b: { sequence: number }) => b.sequence)).toEqual([1, 2]);
    expect(demo.batting.striker.player.name).toBeTruthy();
    expect(demo.bowler.player.name).toBeTruthy();
  });

  it('reports batsman and bowler figures derived from persisted balls', async () => {
    await deliver(normal(4));
    await deliver(normal(6));
    await deliver(normal(1));

    const res = await request(app).get('/api/matches/demo');
    const match = res.body.match;
    // 4 + 6 + 1 = 11, strike swapped after the single.
    expect(match.currentScore).toBe(11);
    expect(match.batting.striker.player.shortName).toBe('R Kulkarni');
    expect(match.batting.striker.runs).toBe(0);
    expect(match.batting.nonStriker.player.shortName).toBe('A Deshmukh');
    expect(match.batting.nonStriker.runs).toBe(11);
    expect(match.batting.nonStriker.fours).toBe(1);
    expect(match.batting.nonStriker.sixes).toBe(1);
    expect(match.bowler.player.shortName).toBe('S Kumar');
    expect(match.bowler.legalBalls).toBe(3);
    expect(match.bowler.runsConceded).toBe(11);
  });
});

export { TEST_DATABASE_URL };
