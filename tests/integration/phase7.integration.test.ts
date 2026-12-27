import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { DeliveryInput, InningsSummarySocketEvent } from '@krikbuzz/shared';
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
import { setAIProviderForTests } from '../../apps/server/src/modules/ai/ai.registry.js';
import { MockAIProvider } from '../../apps/server/src/modules/ai/providers/mock.provider.js';
import { AIUnavailableError } from '../../apps/server/src/modules/ai/ai-errors.js';
import type { AIProvider } from '../../apps/server/src/modules/ai/ai-provider.interface.js';
import { processPendingSummaries } from '../../apps/server/src/modules/ai-summary/summary.service.js';
import {
  configurePushForTests,
  resetPushForTests,
} from '../../apps/server/src/modules/notifications/notifications.config.js';
import { processPendingNotifications } from '../../apps/server/src/modules/notifications/notifications.service.js';
import { getMetricValue, resetMetricsForTests } from '../../apps/server/src/lib/metrics.js';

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
  await startMatchIfNeeded(prisma, 'demo');
  setAIProviderForTests(new MockAIProvider());
  resetPushForTests();
});

afterEach(() => {
  setAIProviderForTests(null);
  resetPushForTests();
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

async function signupFan(): Promise<{ token: string; userId: string; name: string }> {
  counter += 1;
  const name = `P7 Fan ${counter}`;
  const res = await request(app)
    .post('/api/auth/signup')
    .send({ name, email: `p7-fan-${counter}@example.com`, password: 'SecurePassword123' })
    .expect(201);
  return { token: res.body.token, userId: res.body.user.id, name };
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

const FAKE_SUBSCRIPTION = {
  endpoint: 'https://push.example.com/subscription/abc123',
  keys: { p256dh: 'B'.repeat(87), auth: 'C'.repeat(22) },
};

describe('Push notification subscription + preferences API', () => {
  it('reports push configuration publicly without exposing the private key', async () => {
    const disabled = await request(app).get('/api/push/config');
    expect(disabled.status).toBe(200);
    expect(disabled.body).toEqual({ enabled: false, publicKey: null });

    configurePushForTests({ enabled: true, publicKey: 'public-key' });
    const enabled = await request(app).get('/api/push/config');
    expect(enabled.status).toBe(200);
    expect(enabled.body).toEqual({ enabled: true, publicKey: 'public-key' });
    expect(JSON.stringify(enabled.body)).not.toContain('private');
  });

  it('requires a FAN account to subscribe, and validates the payload', async () => {
    const { token } = await signupFan();
    const anon = await request(app)
      .post('/api/push/subscribe')
      .send({ subscription: FAKE_SUBSCRIPTION });
    expect(anon.status).toBe(401);

    const invalid = await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({
        subscription: {
          endpoint: 'http://insecure.example.com/x',
          keys: { p256dh: 'x', auth: 'y' },
        },
      });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const ok = await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION, userAgent: 'Vitest' });
    expect(ok.status).toBe(201);
    expect(ok.body.subscription.endpoint).toBe(FAKE_SUBSCRIPTION.endpoint);
    expect(await prisma.pushSubscription.count()).toBe(1);
  });

  it('upserts on the same endpoint (re-subscribe does not duplicate) and unsubscribes idempotently', async () => {
    const { token } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    expect(await prisma.pushSubscription.count()).toBe(1);

    await request(app)
      .post('/api/push/unsubscribe')
      .set(bearer(token))
      .send({ endpoint: FAKE_SUBSCRIPTION.endpoint })
      .expect(204);
    await request(app)
      .post('/api/push/unsubscribe')
      .set(bearer(token))
      .send({ endpoint: FAKE_SUBSCRIPTION.endpoint })
      .expect(204);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it('returns defaults and persists partial preference updates', async () => {
    const { token } = await signupFan();
    const initial = await request(app).get('/api/push/preferences').set(bearer(token));
    expect(initial.status).toBe(200);
    expect(initial.body.preferences).toEqual({
      enabled: true,
      wickets: true,
      boundaries: true,
      overCompleted: false,
      matchCompleted: true,
      predictions: true,
      summaries: false,
    });

    const updated = await request(app)
      .put('/api/push/preferences')
      .set(bearer(token))
      .send({ wickets: false, overCompleted: true });
    expect(updated.status).toBe(200);
    expect(updated.body.preferences).toMatchObject({
      wickets: false,
      overCompleted: true,
      enabled: true,
    });

    const empty = await request(app).put('/api/push/preferences').set(bearer(token)).send({});
    expect(empty.status).toBe(400);
  });
});

describe('Profile API', () => {
  it('requires authentication', async () => {
    expect((await request(app).get('/api/profile')).status).toBe(401);
  });

  it('returns account information, real activity stats and preferences without secrets', async () => {
    const { token, userId, name } = await signupFan();
    const profile = await request(app).get('/api/profile').set(bearer(token));
    expect(profile.status).toBe(200);
    expect(profile.body.user).toMatchObject({ id: userId, name, role: 'FAN' });
    expect(profile.body.user).not.toHaveProperty('passwordHash');
    expect(profile.body.stats).toMatchObject({
      predictions: 0,
      points: 0,
      exactPredictions: 0,
      chatMessages: 0,
    });
    expect(profile.body.push).toEqual({ configured: false, subscriptions: 0 });
  });

  it('updates the display name and issues a fresh token', async () => {
    const { token, userId } = await signupFan();
    const res = await request(app)
      .patch('/api/profile')
      .set(bearer(token))
      .send({ name: 'Renamed Fan' });
    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('Renamed Fan');
    expect(typeof res.body.token).toBe('string');
    const me = await request(app).get('/api/auth/me').set(bearer(res.body.token));
    expect(me.body.user).toMatchObject({ id: userId, name: 'Renamed Fan' });

    const invalid = await request(app).patch('/api/profile').set(bearer(token)).send({ name: 'x' });
    expect(invalid.status).toBe(400);
  });
});

describe('Push notification outbox', () => {
  it('enqueues one durable job per notable delivery inside the ball transaction', async () => {
    await deliver(normal(4)); // boundary
    await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' })); // wicket
    await deliver(normal(1));
    await deliver(normal(6)); // six
    const jobs = await prisma.notificationJob.findMany({ orderBy: { createdAt: 'asc' } });
    expect(jobs.map((j) => [j.eventType, j.ballSequence])).toEqual([
      ['BOUNDARY', 1],
      ['WICKET', 2],
      ['BOUNDARY', 4],
    ]);
    // One job per over completion (6th legal ball).
    for (const runs of [1, 1, 0, 0, 0]) await deliver(normal(runs));
    const overJobs = await prisma.notificationJob.findMany({
      where: { eventType: 'OVER_COMPLETED' },
    });
    expect(overJobs).toHaveLength(1);
    expect(overJobs[0]!.ballSequence).toBe(6);
  });

  it('dispatches a wicket push to an opted-in subscriber and honours preferences', async () => {
    const { token, userId } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);

    const sent: Array<{ endpoint: string; payload: { title: string; body: string; url: string } }> =
      [];
    configurePushForTests({ enabled: true }, async (target, payload) => {
      sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
      return { statusCode: 201 };
    });

    await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    const result = await processPendingNotifications(prisma);
    expect(result.delivered).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.endpoint).toBe(FAKE_SUBSCRIPTION.endpoint);
    expect(sent[0]!.payload.title).toMatch(/Wicket!/);
    expect(sent[0]!.payload.body).toMatch(/Mumbai Strikers \d+\/\d+ after/);
    expect(sent[0]!.payload.url).toBe('/matches/demo');

    const sub = await prisma.pushSubscription.findFirstOrThrow({ where: { userId } });
    expect(sub.lastDeliveredAt).toBeTruthy();
    expect(sub.failureCount).toBe(0);
  });

  it('does not notify a fan who disabled the event type or the master switch', async () => {
    const { token } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    await request(app)
      .put('/api/push/preferences')
      .set(bearer(token))
      .send({ wickets: false })
      .expect(200);

    let calls = 0;
    configurePushForTests({ enabled: true }, async () => {
      calls += 1;
      return { statusCode: 201 };
    });
    await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    const res = await processPendingNotifications(prisma);
    expect(res.skipped).toBe(1);
    expect(calls).toBe(0);

    // Boundaries are still enabled → delivered.
    await deliver(normal(4));
    const res2 = await processPendingNotifications(prisma);
    expect(res2.delivered).toBe(1);
    expect(calls).toBe(1);
  });

  it('skips jobs without failing when push is not configured', async () => {
    const { token } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    await deliver(normal(6));
    const res = await processPendingNotifications(prisma);
    expect(res.skipped).toBe(1);
    const job = await prisma.notificationJob.findFirstOrThrow();
    expect(job.status).toBe('SKIPPED');
    expect(job.lastErrorCode).toBe('PUSH_NOT_CONFIGURED');
  });

  it('removes expired subscriptions (410) and retries transient failures', async () => {
    const { token, userId } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);

    configurePushForTests({ enabled: true }, async () => {
      const err = Object.assign(new Error('Gone'), { statusCode: 410 });
      throw err;
    });
    await deliver(normal(4));
    const gone = await processPendingNotifications(prisma);
    expect(gone.removedSubscriptions).toBe(1);
    expect(await prisma.pushSubscription.count({ where: { userId } })).toBe(0);
    expect(gone.skipped).toBe(1);

    // Transient failure → retried with backoff, then FAILED after max attempts.
    await prisma.notificationJob.deleteMany();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    configurePushForTests({ enabled: true }, async () => {
      throw Object.assign(new Error('Service unavailable'), { statusCode: 503 });
    });
    await deliver(normal(6));
    const t0 = new Date();
    const first = await processPendingNotifications(prisma, { now: t0 });
    expect(first.retried).toBe(1);
    let job = await prisma.notificationJob.findFirstOrThrow({ where: { eventType: 'BOUNDARY' } });
    expect(job.status).toBe('PENDING');
    const retryAt = job.nextAttemptAt!.getTime();
    expect(retryAt).toBeGreaterThan(t0.getTime());

    // Attempts 2 and 3 exhaust retries (MAX_ATTEMPTS = 4) → FAILED.
    await processPendingNotifications(prisma, { now: new Date(retryAt + 10) });
    job = await prisma.notificationJob.findUniqueOrThrow({ where: { id: job.id } });
    const retry2 = job.nextAttemptAt!.getTime();
    await processPendingNotifications(prisma, { now: new Date(retry2 + 10) });
    job = await prisma.notificationJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(job.attempts).toBe(3);
    expect(job.status).toBe('PENDING');
    await processPendingNotifications(prisma, { now: new Date(job.nextAttemptAt!.getTime() + 10) });
    job = await prisma.notificationJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(job.status).toBe('FAILED');
  });

  it('enqueues a personal prediction-result push when an over is scored', async () => {
    const { token, userId } = await signupFan();
    await request(app)
      .post('/api/push/subscribe')
      .set(bearer(token))
      .send({ subscription: FAKE_SUBSCRIPTION })
      .expect(201);
    // Predict over 1 (0-5) then bowl a 4-run over (4 runs → exact).
    const pred = await request(app)
      .post('/api/matches/demo/predictions')
      .set(bearer(token))
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(pred.status).toBe(201);
    for (const runs of [1, 1, 1, 1, 0, 0]) await deliver(normal(runs));

    const job = await prisma.notificationJob.findFirstOrThrow({
      where: { eventType: 'PREDICTION_SCORED' },
    });
    expect(job.userId).toBe(userId);

    const sent: Array<{ payload: { title: string; body: string; url: string } }> = [];
    configurePushForTests({ enabled: true }, async (_target, payload) => {
      sent.push({ payload: JSON.parse(payload) });
      return { statusCode: 201 };
    });
    const res = await processPendingNotifications(prisma);
    expect(res.delivered).toBe(1);
    const push = sent.find((s) => s.payload.title.includes('Prediction scored'));
    expect(push?.payload.body).toMatch(/Over 1 went for 4 runs/);
    expect(push?.payload.body).toMatch(/\+10 pts/);
    expect(push?.payload.url).toBe('/predictions');
  });
});

describe('AI innings summary outbox', () => {
  async function completeFirstInnings(): Promise<void> {
    // 10 wickets ends the innings mid-over; 10 legal balls is enough.
    for (let i = 0; i < 10; i += 1) {
      await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    }
  }

  it('creates exactly one durable PENDING summary when an innings completes (idempotent)', async () => {
    await completeFirstInnings();
    const summaries = await prisma.inningsSummary.findMany();
    expect(summaries).toHaveLength(1);
    const row = summaries[0]!;
    expect(row).toMatchObject({
      matchId: 'demo',
      cycleNumber: 1,
      inningsNumber: 1,
      generationStatus: 'PENDING',
      text: '',
    });
    // The match moved on to the second innings; the first innings is COMPLETED.
    const first = await prisma.innings.findFirstOrThrow({
      where: { inningsNumber: 1, cycleNumber: 1 },
    });
    expect(first.status).toBe('COMPLETED');
    expect(row.inningsId).toBe(first.id);

    // Unique per innings: re-running the enqueue helper is a no-op.
    const { enqueueInningsSummary } =
      await import('../../apps/server/src/modules/ai-summary/summary.service.js');
    await enqueueInningsSummary(prisma, {
      matchId: 'demo',
      inningsId: first.id,
      cycleNumber: 1,
      inningsNumber: 1,
    });
    expect(await prisma.inningsSummary.count()).toBe(1);
  });

  it('generates the summary asynchronously from verified evidence, stores it once and publishes', async () => {
    await deliver(normal(4));
    await deliver(normal(6));
    for (let i = 0; i < 10; i += 1) {
      await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' }));
    }
    const published: InningsSummarySocketEvent[] = [];
    const result = await processPendingSummaries(prisma, {
      provider: new MockAIProvider(),
      publish: (_matchId, event) => published.push(event),
    });
    expect(result).toEqual({ claimed: 1, completed: 1, failed: 0, retried: 0 });
    expect(published).toHaveLength(1);
    expect(published[0]!.type).toBe('summary');
    expect(published[0]!.summary).toMatchObject({
      inningsNumber: 1,
      status: 'COMPLETED',
      provider: 'mock',
    });

    const row = await prisma.inningsSummary.findFirstOrThrow();
    expect(row.generationStatus).toBe('COMPLETED');
    expect(row.provider).toBe('MOCK');
    expect(row.text).toContain('Mumbai Strikers');
    expect(row.text).toContain('10/10');
    expect(row.text.toLowerCase()).toContain('all out');

    // Idempotent: a second pass claims nothing.
    const second = await processPendingSummaries(prisma, {
      provider: new MockAIProvider(),
      publish: () => undefined,
    });
    expect(second.claimed).toBe(0);
    expect(await prisma.inningsSummary.count()).toBe(1);

    // The API serves the completed summary for the current cycle.
    const res = await request(app).get('/api/matches/demo/summaries?cycle=1');
    expect(res.status).toBe(200);
    expect(res.body.summaries).toHaveLength(1);
    expect(res.body.summaries[0]).toMatchObject({
      inningsNumber: 1,
      status: 'COMPLETED',
      provider: 'mock',
    });
    expect(res.body.aiConfigured).toBe(true);

    // A notification job for the AI summary was queued (opt-in preference).
    const job = await prisma.notificationJob.findFirst({ where: { eventType: 'INNINGS_SUMMARY' } });
    expect(job).toBeTruthy();
  });

  it('does not fabricate a summary when no AI provider is configured', async () => {
    await completeFirstInnings();
    const res = await processPendingSummaries(prisma, { provider: null });
    expect(res.claimed).toBe(0);
    const row = await prisma.inningsSummary.findFirstOrThrow();
    expect(row.generationStatus).toBe('PENDING');
    expect(row.text).toBe('');
  });

  it('retries provider failures with backoff and marks FAILED after max attempts without blocking the innings', async () => {
    await completeFirstInnings();
    const failing: AIProvider = {
      name: 'mock',
      model: 'failing',
      moderateMessage: async () => ({ decision: 'APPROVE', category: 'SAFE', confidence: 1 }),
      generateCommentary: async () => ({ commentary: 'x' }),
      answerMatchQuestion: async () => ({ answer: 'x', grounded: true, sources: [] }),
      generateInningsSummary: async () => {
        throw new AIUnavailableError('provider down', true);
      },
    };
    const t0 = new Date('2026-01-01T10:00:00.000Z');
    const first = await processPendingSummaries(prisma, {
      provider: failing,
      now: t0,
      maxAttempts: 2,
    });
    expect(first.retried).toBe(1);
    let row = await prisma.inningsSummary.findFirstOrThrow();
    expect(row.generationStatus).toBe('PENDING');
    expect(row.lastErrorCode).toBe('AI_UNAVAILABLE');

    const second = await processPendingSummaries(prisma, {
      provider: failing,
      now: new Date(row.nextRetryAt!.getTime() + 10),
      maxAttempts: 2,
    });
    expect(second.failed).toBe(1);
    row = await prisma.inningsSummary.findFirstOrThrow();
    expect(row.generationStatus).toBe('FAILED');
    expect(row.processedAt).toBeTruthy();

    // The API reports the honest unavailable state.
    const res = await request(app).get('/api/matches/demo/summaries?cycle=1');
    expect(res.body.summaries[0]).toMatchObject({ status: 'FAILED', summary: null });
  });

  it('returns 404 for an unknown match', async () => {
    const res = await request(app).get('/api/matches/nope/summaries');
    expect(res.status).toBe(404);
  });
});

describe('Metrics endpoint', () => {
  it('exposes Prometheus text metrics with real HTTP and operational gauges', async () => {
    resetMetricsForTests();
    await request(app).get('/api/health').expect(200);
    const res = await request(app).get('/api/metrics');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('krikbuzz_http_requests_total');
    expect(res.text).toContain('krikbuzz_http_request_duration_seconds_bucket');
    expect(res.text).toContain('krikbuzz_ws_connections_active');
    expect(res.text).toContain('krikbuzz_commentary_jobs_pending');
    expect(res.text).toContain('krikbuzz_notification_jobs_pending');
    expect(res.text).toContain('krikbuzz_innings_summary_jobs_pending');
    expect(res.text).toContain('krikbuzz_simulator_running');
    // The health route is counted with a low-cardinality route label.
    expect(res.text).toMatch(
      /krikbuzz_http_requests_total\{method="GET",route="\/api\/health",status="2xx"\} \d+/,
    );
    // Metrics themselves are not counted (avoids scrape feedback loops).
    expect(res.text).not.toContain('route="/api/metrics"');
  });

  it('increments counters for real API activity', async () => {
    resetMetricsForTests();
    const { token } = await signupFan();
    await request(app).get('/api/matches').expect(200);
    await request(app).get('/api/matches/demo/predictions').set(bearer(token)).expect(200);
    expect(
      getMetricValue('krikbuzz_http_requests_total', {
        method: 'GET',
        route: '/api/matches',
        status: '2xx',
      }),
    ).toBeGreaterThanOrEqual(1);
    // Auth routes keep their full mount path (baseUrl + route path).
    await request(app).get('/api/auth/me').set(bearer(token)).expect(200);
    expect(
      getMetricValue('krikbuzz_http_requests_total', {
        method: 'GET',
        route: '/api/auth/me',
        status: '2xx',
      }),
    ).toBe(1);
    // Unmatched routes collapse to a single low-cardinality label.
    await request(app).get('/api/definitely-not-a-route-xyz');
    const res = await request(app).get('/api/metrics');
    expect(res.text).toContain('route="unmatched"');
    expect(res.text).not.toContain('definitely-not-a-route-xyz');
  });
});

describe('Readiness includes worker status', () => {
  it('reports worker checks without degrading readiness', async () => {
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.checks).toMatchObject({
      database: 'ok',
      commentaryWorker: 'disabled',
      summaryWorker: 'disabled',
      notificationWorker: 'disabled',
    });
    expect(res.body.status).toBe('ok');
  });
});

void configureTestEnv;
