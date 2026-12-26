import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import {
  createTestApp,
  createTestPrisma,
  resetDatabase,
  configureTestEnv,
} from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';

let app: Express;
let prisma: PrismaClient;

beforeAll(async () => {
  ({ app } = createTestApp());
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function seedMatchAndTeams() {
  const home = await prisma.team.create({
    data: { name: 'Mumbai Strikers', shortName: 'MUM', primaryColor: '#54B8E8' },
  });
  const away = await prisma.team.create({
    data: { name: 'Chennai Chargers', shortName: 'CHE', primaryColor: '#F59E0B' },
  });
  const match = await prisma.match.create({
    data: {
      id: 'demo',
      title: 'Mumbai Strikers vs Chennai Chargers — Demo Match',
      venue: 'Demo Stadium',
      status: 'UPCOMING',
      homeTeamId: home.id,
      awayTeamId: away.id,
    },
  });
  return { home, away, match };
}

async function createUserWithToken(role: 'FAN' | 'ADMIN', email: string): Promise<string> {
  const env = configureTestEnv();
  const user = await prisma.user.create({
    data: { name: role === 'ADMIN' ? 'Admin User' : 'Fan User', email, passwordHash: 'x', role },
  });
  return jwt.sign({ role: user.role, name: user.name, email: user.email }, env.JWT_SECRET, {
    subject: user.id,
    expiresIn: '1h',
    issuer: 'krikbuzz-live',
    audience: 'krikbuzz-web',
  });
}

describe('GET /api/matches', () => {
  it('returns an empty list when no matches exist', async () => {
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ matches: [] });
  });

  it('returns matches with teams and scoreboard fields', async () => {
    await seedMatchAndTeams();
    const res = await request(app).get('/api/matches');
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toMatchObject({
      id: 'demo',
      title: 'Mumbai Strikers vs Chennai Chargers — Demo Match',
      status: 'UPCOMING',
      currentScore: 0,
      wickets: 0,
      legalBalls: 0,
      sequence: 0,
      currentInnings: 0,
    });
    expect(res.body.matches[0].homeTeam.shortName).toBe('MUM');
    expect(res.body.matches[0].awayTeam.shortName).toBe('CHE');
  });

  it('orders LIVE matches before UPCOMING', async () => {
    const { home, away } = await seedMatchAndTeams();
    await prisma.match.create({
      data: {
        id: 'live-one',
        title: 'Live Match',
        status: 'LIVE',
        homeTeamId: home.id,
        awayTeamId: away.id,
      },
    });
    const res = await request(app).get('/api/matches');
    expect(res.body.matches.map((m: { id: string }) => m.id)).toEqual(['live-one', 'demo']);
  });
});

describe('GET /api/matches/:id', () => {
  it('returns 404 for an unknown match', async () => {
    const res = await request(app).get('/api/matches/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns match detail', async () => {
    await seedMatchAndTeams();
    const res = await request(app).get('/api/matches/demo');
    expect(res.status).toBe(200);
    expect(res.body.match.id).toBe('demo');
  });
});

describe('role enforcement', () => {
  it('FAN cannot access admin overview (403)', async () => {
    const token = await createUserWithToken('FAN', 'fan@example.com');
    const res = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('anonymous cannot access admin overview (401)', async () => {
    const res = await request(app).get('/api/admin/overview');
    expect(res.status).toBe(401);
  });

  it('ADMIN can access admin overview', async () => {
    const token = await createUserWithToken('ADMIN', 'admin@example.com');
    const res = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.overview.users.admins).toBe(1);
    expect(res.body.overview.realtime).toMatchObject({
      connectedClients: 0,
      subscribedClients: 0,
      websocketEnabled: false,
    });
  });

  it('FAN cannot call simulate (403); ADMIN actions are validated (400 for unknown action)', async () => {
    const fanToken = await createUserWithToken('FAN', 'fan@example.com');
    const adminToken = await createUserWithToken('ADMIN', 'admin@example.com');

    const fanRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'step' });
    expect(fanRes.status).toBe(403);

    const adminRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start' });
    expect(adminRes.status).toBe(400);
    expect(adminRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('future prediction endpoint requires auth and reports 501 to a FAN', async () => {
    const token = await createUserWithToken('FAN', 'fan@example.com');
    const anon = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ overNumber: 1, bucket: 'ZERO_TO_FIVE' });
    expect(anon.status).toBe(401);

    const res = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${token}`)
      .send({ overNumber: 1, bucket: 'ZERO_TO_FIVE' });
    expect(res.status).toBe(501);
  });
});
