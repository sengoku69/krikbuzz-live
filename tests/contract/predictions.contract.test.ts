import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import type { DeliveryInput } from '@krikbuzz/shared';
import {
  configureTestEnv,
  createTestApp,
  createTestPrisma,
  resetDatabase,
} from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import {
  processDelivery,
  startMatchIfNeeded,
} from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';

let app: Express;
let prisma: PrismaClient;
let counter = 0;

beforeAll(() => {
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

const deliver = (delivery: DeliveryInput) => processDelivery(prisma, { matchId: 'demo', delivery });

async function signupFan(): Promise<{ token: string; userId: string }> {
  counter += 1;
  const email = `pred-fan-${counter}@example.com`;
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name: `Fan ${counter}`, email, password: 'SecurePassword123' })
    .expect(201);
  return { token: res.body.token, userId: res.body.user.id };
}

async function adminToken(): Promise<string> {
  const env = configureTestEnv();
  const user = await prisma.user.create({
    data: {
      name: 'Admin',
      email: `pred-admin-${counter}@example.com`,
      passwordHash: 'x',
      role: 'ADMIN',
    },
  });
  counter += 1;
  return jwt.sign({ role: 'ADMIN', name: user.name, email: user.email }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: '1h',
    issuer: 'krikbuzz-live',
    audience: 'krikbuzz-web',
  });
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('POST /api/matches/:id/predictions — authentication and roles', () => {
  it('returns 401 for unauthenticated requests', async () => {
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 403 for ADMIN accounts (fan-only participation)', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const token = await adminToken();
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('POST /api/matches/:id/predictions — validation', () => {
  it('returns 400 for malformed request bodies', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();
    for (const body of [
      {},
      { innings: 'abc', over: 1, bucket: '0-5' },
      { innings: 1, over: 1 },
      { innings: 1, over: 1, bucket: 123 },
    ]) {
      const res = await request(app)
        .post('/api/matches/demo/predictions')
        .set(bearer(token))
        .send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('returns 422 INVALID_PREDICTION for an invalid bucket', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '12+' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_PREDICTION');
  });

  it('returns 422 INVALID_PREDICTION for non-positive innings or over', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();
    const badInnings = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 0, over: 1, bucket: '0-5' });
    expect(badInnings.status).toBe(422);
    expect(badInnings.body.error.code).toBe('INVALID_PREDICTION');

    const badOver = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(badOver.status).toBe(422);
    expect(badOver.body.error.code).toBe('INVALID_PREDICTION');
  });

  it('returns 404 for an unknown match', async () => {
    const { token } = await signupFan();
    const res = await request(app)
      .post('/api/matches/does-not-exist/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MATCH_NOT_FOUND');
  });

  it('returns 409 PREDICTION_WINDOW_CLOSED before the match starts', async () => {
    const { token } = await signupFan();
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PREDICTION_WINDOW_CLOSED');
  });
});

describe('POST /api/matches/:id/predictions — success path', () => {
  it('accepts a prediction for over 1 before the first ball and returns the saved prediction', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token, userId } = await signupFan();
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({
      matchId: 'demo',
      innings: 1,
      over: 1,
      bucket: '6-10',
      status: 'PENDING',
      points: 0,
      actualRuns: null,
      actualBucket: null,
    });
    expect(res.body.prediction.id).toBeTruthy();
    expect(res.body.prediction.inningsId).toBeTruthy();

    const row = await prisma.prediction.findFirstOrThrow({ where: { matchId: 'demo' } });
    expect(row.userId).toBe(userId);
    expect(row.inningsNumber).toBe(1);
    expect(row.overNumber).toBe(1);
    expect(row.status).toBe('PENDING');
  });

  it('ignores userId and points supplied in the request body', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token, userId } = await signupFan();
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5', userId: 'someone-else', points: 999 });
    expect(res.status).toBe(201);
    expect(res.body.prediction.userId).toBe(userId);
    expect(res.body.prediction.points).toBe(0);
    const row = await prisma.prediction.findFirstOrThrow();
    expect(row.userId).toBe(userId);
    expect(row.points).toBe(0);
  });

  it('predicts the next unstarted over while an over is in progress', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    await deliver(normal(1)); // over 1 started
    const { token } = await signupFan();

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 2, bucket: '11+' });
    expect(res.status).toBe(201);
    expect(res.body.prediction.over).toBe(2);
    expect(res.body.prediction.bucket).toBe('11+');
  });

  it('rejects predictions for an over that has already started (409 PREDICTION_LOCKED)', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    await deliver(normal(1)); // over 1 started
    const { token } = await signupFan();

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PREDICTION_LOCKED');
  });

  it('rejects predictions for a future over that is not the next unstarted over', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    await deliver(normal(1)); // over 1 started, next unstarted is 2
    const { token } = await signupFan();

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 3, bucket: '0-5' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_PREDICTION');
  });

  it('rejects predictions for an innings that is not active', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 2, over: 1, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INNINGS_NOT_ACTIVE');
  });

  it('rejects duplicate submissions without modifying the original prediction', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();
    await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' })
      .expect(201);

    const dup = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PREDICTION_ALREADY_EXISTS');

    const rows = await prisma.prediction.findMany({ where: { matchId: 'demo' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.bucket).toBe('ZERO_TO_FIVE');
  });

  it('allows multiple fans to predict the same over', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const a = await signupFan();
    const b = await signupFan();
    await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(a.token))
      .send({ innings: 1, over: 1, bucket: '0-5' })
      .expect(201);
    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(b.token))
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(res.status).toBe(201);
    expect(await prisma.prediction.count({ where: { matchId: 'demo' } })).toBe(2);
  });

  it('opens the second innings for predictions after the first innings completes, rejecting historical innings', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    const { token } = await signupFan();
    // 10 wickets: over 1 has 6 legal balls, over 2 ends the innings on its 4th ball.
    for (let i = 0; i < 10; i += 1) {
      await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    }
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentInnings).toBe(2);

    const historical = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(historical.status).toBe(409);
    expect(historical.body.error.code).toBe('INNINGS_NOT_ACTIVE');

    const current = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 2, over: 1, bucket: '0-5' });
    expect(current.status).toBe(201);
    expect(current.body.prediction.innings).toBe(2);
    expect(current.body.prediction.over).toBe(1);
  });
});

describe('GET /api/matches/:id/predictions — user prediction state', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/matches/demo/predictions');
    expect(res.status).toBe(401);
  });

  it('returns the prediction window, target over, predictions and statistics', async () => {
    await startMatchIfNeeded(prisma, 'demo');
    await deliver(normal(1)); // over 1 started
    const { token } = await signupFan();
    await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 2, bucket: '6-10' })
      .expect(201);

    const res = await request(app).get('/api/matches/demo/predictions').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe('demo');
    expect(res.body.matchStatus).toBe('LIVE');
    expect(res.body.window).toMatchObject({ open: true, status: 'OPEN' });
    expect(res.body.target).toMatchObject({
      inningsNumber: 1,
      cycleNumber: 1,
      currentOver: 1,
      nextOver: 2,
    });
    expect(res.body.predictions).toHaveLength(1);
    expect(res.body.predictions[0]).toMatchObject({
      innings: 1,
      over: 2,
      bucket: '6-10',
      status: 'PENDING',
    });
    expect(res.body.stats).toEqual({
      totalPredictions: 1,
      scoredPredictions: 0,
      pendingPredictions: 1,
      exactPredictions: 0,
      adjacentPredictions: 0,
      incorrectPredictions: 0,
      totalPoints: 0,
      accuracy: 0,
    });
  });

  it('returns 404 for an unknown match', async () => {
    const { token } = await signupFan();
    const res = await request(app).get('/api/matches/nope/predictions').set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MATCH_NOT_FOUND');
  });
});

describe('GET /api/matches/:id/leaderboard', () => {
  it('returns an empty leaderboard for a match without scored predictions', async () => {
    const res = await request(app).get('/api/matches/demo/leaderboard');
    expect(res.status).toBe(200);
    expect(res.body.matchId).toBe('demo');
    expect(res.body.leaderboard).toEqual([]);
    expect(typeof res.body.generatedAt).toBe('string');
  });

  it('returns 404 for an unknown match', async () => {
    const res = await request(app).get('/api/matches/missing/leaderboard');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MATCH_NOT_FOUND');
  });

  it('is public (no authentication required)', async () => {
    const res = await request(app).get('/api/matches/demo/leaderboard');
    expect(res.status).toBe(200);
  });
});
