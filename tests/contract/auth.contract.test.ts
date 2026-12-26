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

const validSignup = {
  name: 'Demo User',
  email: 'user@example.com',
  password: 'SecurePassword123',
};

describe('GET /api/health', () => {
  it('returns exactly { status: "ok" }', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('POST /api/auth/signup', () => {
  it('creates a FAN account and returns a token and public user', async () => {
    const res = await request(app).post('/api/auth/signup').send(validSignup);
    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      name: 'Demo User',
      email: 'user@example.com',
      role: 'FAN',
    });
    expect(res.body.user.id).toBeTruthy();
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password).toBeUndefined();

    // Session cookie is set as HttpOnly.
    const setCookie = res.headers['set-cookie'];
    expect(Array.isArray(setCookie)).toBe(true);
    expect(String(setCookie?.[0])).toMatch(/krikbuzz_session=/);
    expect(String(setCookie?.[0])).toMatch(/HttpOnly/i);
  });

  it('rejects duplicate email with 409', async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
    const res = await request(app).post('/api/auth/signup').send(validSignup);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('ignores any role supplied in the payload and always creates a FAN', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...validSignup, role: 'ADMIN' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('FAN');

    const stored = await prisma.user.findUnique({ where: { email: validSignup.email } });
    expect(stored?.role).toBe('FAN');
  });

  it('validates inputs (email, password strength, name)', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'A', email: 'bad-email', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details)).toBe(true);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'email', 'password']));
  });

  it('stores a hashed password, never the plain text', async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
    const stored = await prisma.user.findUnique({ where: { email: validSignup.email } });
    expect(stored?.passwordHash).toBeTruthy();
    expect(stored?.passwordHash).not.toBe(validSignup.password);
    expect(stored?.passwordHash.startsWith('$2')).toBe(true);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await request(app).post('/api/auth/signup').send(validSignup).expect(201);
  });

  it('returns token and user for valid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validSignup.email, password: validSignup.password });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ name: 'Demo User', email: 'user@example.com' });
    expect(typeof res.body.token).toBe('string');
  });

  it('rejects an invalid password with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validSignup.email, password: 'WrongPassword123' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an unknown email with 401 and the same message', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: validSignup.password });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Invalid email or password');
  });

  it('rejects malformed input with 400', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nope', password: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('JWT authentication and role enforcement', () => {
  it('accepts a Bearer token on /api/auth/me', async () => {
    const signup = await request(app).post('/api/auth/signup').send(validSignup).expect(201);
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signup.body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('user@example.com');
  });

  it('accepts the HttpOnly session cookie on /api/auth/me', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/signup').send(validSignup).expect(201);
    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('user@example.com');
  });

  it('rejects missing tokens with 401', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects malformed tokens with 401', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not-a-jwt');
    expect(res.status).toBe(401);
  });

  it('rejects expired tokens with 401', async () => {
    const env = configureTestEnv();
    const expired = jwt.sign(
      { role: 'FAN', name: 'Old', email: 'old@example.com' },
      env.JWT_SECRET,
      { subject: 'someone', expiresIn: -10, issuer: 'krikbuzz-live', audience: 'krikbuzz-web' },
    );
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('rejects tokens signed with a different secret', async () => {
    const forged = jwt.sign(
      { role: 'ADMIN', name: 'Evil', email: 'e@x.com' },
      'wrong-secret-0123456789012345678901234567',
      {
        subject: 'x',
        expiresIn: '1h',
        issuer: 'krikbuzz-live',
        audience: 'krikbuzz-web',
      },
    );
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });
});
