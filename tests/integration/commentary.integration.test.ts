import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CommentarySocketEvent, DeliveryInput } from '@krikbuzz/shared';
import { configureTestEnv, createTestPrisma, resetDatabase } from '../support/helpers.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import {
  processDelivery,
  startMatchIfNeeded,
} from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';
import { processPendingCommentary } from '../../apps/server/src/modules/ai-commentary/commentary.service.js';
import { MockAIProvider } from '../../apps/server/src/modules/ai/providers/mock.provider.js';
import { AIUnavailableError } from '../../apps/server/src/modules/ai/ai-errors.js';
import type { AIProvider } from '../../apps/server/src/modules/ai/ai-provider.interface.js';

let prisma: PrismaClient;

beforeAll(() => {
  configureTestEnv();
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
  await startMatchIfNeeded(prisma, 'demo');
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

function failingProvider(): AIProvider {
  return {
    name: 'mock',
    model: 'failing-model',
    moderateMessage: async () => ({ decision: 'APPROVE', category: 'SAFE', confidence: 1 }),
    generateCommentary: async () => {
      throw new AIUnavailableError('provider down', true);
    },
    answerMatchQuestion: async () => ({ answer: 'x', grounded: true, sources: [] }),
  };
}

describe('AI commentary outbox', () => {
  it('creates exactly one durable PENDING job per committed ball without blocking delivery', async () => {
    await deliver(normal(4));
    await deliver(normal(1));

    const jobs = await prisma.commentary.findMany({ orderBy: { ballSequence: 'asc' } });
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.ballSequence)).toEqual([1, 2]);
    for (const job of jobs) {
      expect(job.generationStatus).toBe('PENDING');
      expect(job.text).toBe('');
      expect(job.attempts).toBe(0);
      expect(job.model).toBeNull();
    }
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentScore).toBe(5);
    expect(match.sequence).toBe(2);
  });

  it('generates grounded commentary asynchronously, stores it once and publishes once', async () => {
    await deliver(normal(4)); // ball 1: four
    await deliver(normal(0, { wicketType: 'BOWLED', dismissedBatter: 'STRIKER' })); // ball 2: wicket
    await deliver(normal(0)); // ball 3: dot

    const published: Array<{ matchId: string; event: CommentarySocketEvent }> = [];
    const result = await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: (matchId, event) => published.push({ matchId, event }),
    });
    expect(result).toEqual({ claimed: 3, completed: 3, failed: 0, retried: 0 });
    expect(published).toHaveLength(3);
    expect(published.map((p) => p.event.seq)).toEqual([1, 2, 3]);

    const rows = await prisma.commentary.findMany({ orderBy: { ballSequence: 'asc' } });
    for (const row of rows) {
      expect(row.generationStatus).toBe('COMPLETED');
      expect(row.provider).toBe('MOCK');
      expect(row.model).toBe('mock-rules-v1');
      expect(row.processedAt).toBeTruthy();
      expect(row.text.length).toBeGreaterThan(5);
    }
    expect(rows[0]!.text).toMatch(/Four!/);
    expect(rows[1]!.text).toMatch(/Wicket!/);
    expect(rows[2]!.text).toMatch(/Dot ball/);

    // The event matches the documented contract.
    expect(published[0]!.event).toEqual({
      type: 'commentary',
      matchId: 'demo',
      seq: 1,
      commentary: rows[0]!.text,
    });

    // Idempotent: a second pass claims nothing and publishes nothing again.
    const second = await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: (matchId, event) => published.push({ matchId, event }),
    });
    expect(second).toEqual({ claimed: 0, completed: 0, failed: 0, retried: 0 });
    expect(published).toHaveLength(3);
    expect(await prisma.commentary.count()).toBe(3);
  });

  it('includes delivery context such as extras and bowler/batter names', async () => {
    await deliver({ kind: 'WIDE', battingRuns: 0, extraRuns: 1 });
    await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: () => undefined,
    });
    const row = await prisma.commentary.findFirstOrThrow({ where: { ballSequence: 1 } });
    expect(row.generationStatus).toBe('COMPLETED');
    expect(row.text).toMatch(/Wide/);
    expect(row.text.length).toBeLessThanOrEqual(300);
  });

  it('leaves jobs PENDING when no AI provider is configured (never fabricates output)', async () => {
    await deliver(normal(4));
    const result = await processPendingCommentary(prisma, { provider: null });
    expect(result).toEqual({ claimed: 0, completed: 0, failed: 0, retried: 0 });
    const row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('PENDING');
    expect(row.attempts).toBe(0);
    expect(row.text).toBe('');

    // Once a provider becomes available, the queued job completes.
    const recovered = await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: () => undefined,
    });
    expect(recovered.completed).toBe(1);
  });

  it('retries failures with exponential backoff and marks FAILED after max attempts', async () => {
    await deliver(normal(4));
    const provider = failingProvider();
    const publish = (): void => undefined;
    const t0 = new Date('2026-01-01T10:00:00.000Z');
    const maxAttempts = 3;

    const first = await processPendingCommentary(prisma, {
      provider,
      now: t0,
      maxAttempts,
      publish,
    });
    expect(first).toEqual({ claimed: 1, completed: 0, failed: 0, retried: 1 });
    let row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('PENDING');
    expect(row.attempts).toBe(1);
    expect(row.lastErrorCode).toBe('AI_UNAVAILABLE');
    const firstRetryAt = row.nextRetryAt!.getTime();
    expect(firstRetryAt).toBeGreaterThan(t0.getTime());

    // Before nextRetryAt → not due yet.
    const early = await processPendingCommentary(prisma, {
      provider,
      now: new Date(firstRetryAt - 1000),
      maxAttempts,
      publish,
    });
    expect(early.claimed).toBe(0);

    // Second attempt after backoff → still pending with a larger backoff.
    const second = await processPendingCommentary(prisma, {
      provider,
      now: new Date(firstRetryAt + 10),
      maxAttempts,
      publish,
    });
    expect(second.retried).toBe(1);
    row = await prisma.commentary.findFirstOrThrow();
    expect(row.attempts).toBe(2);
    expect(row.nextRetryAt!.getTime()).toBeGreaterThan(firstRetryAt);

    // Third attempt exhausts retries → FAILED, never blocks the match.
    const third = await processPendingCommentary(prisma, {
      provider,
      now: new Date(row.nextRetryAt!.getTime() + 10),
      maxAttempts,
      publish,
    });
    expect(third).toEqual({ claimed: 1, completed: 0, failed: 1, retried: 0 });
    row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('FAILED');
    expect(row.processedAt).toBeTruthy();
    expect(row.attempts).toBe(3);

    // Exhausted jobs are not retried automatically.
    const after = await processPendingCommentary(prisma, {
      provider,
      now: new Date(Date.now() + 60_000),
      maxAttempts,
      publish,
    });
    expect(after.claimed).toBe(0);

    // Cricket state was never affected by AI failures.
    const match = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    expect(match.currentScore).toBe(4);
    expect(match.status).toBe('LIVE');
  });

  it('completes a job once after a transient failure and publishes exactly once', async () => {
    await deliver(normal(6));
    let calls = 0;
    const flaky: AIProvider = {
      name: 'mock',
      model: 'flaky',
      moderateMessage: async () => ({ decision: 'APPROVE', category: 'SAFE', confidence: 1 }),
      generateCommentary: async () => {
        calls += 1;
        if (calls === 1) throw new AIUnavailableError('transient', true);
        return { commentary: 'Six! Massive hit over long-on.' };
      },
      answerMatchQuestion: async () => ({ answer: 'x', grounded: true, sources: [] }),
    };
    const published: CommentarySocketEvent[] = [];
    const t0 = new Date();
    const first = await processPendingCommentary(prisma, {
      provider: flaky,
      now: t0,
      publish: (_m, e) => published.push(e),
    });
    expect(first.retried).toBe(1);
    const row = await prisma.commentary.findFirstOrThrow();
    const retryAt = row.nextRetryAt!.getTime();
    const second = await processPendingCommentary(prisma, {
      provider: flaky,
      now: new Date(retryAt + 10),
      publish: (_m, e) => published.push(e),
    });
    expect(second.completed).toBe(1);
    expect(published).toHaveLength(1);
    expect(published[0]!.commentary).toBe('Six! Massive hit over long-on.');
    const done = await prisma.commentary.findFirstOrThrow();
    expect(done.generationStatus).toBe('COMPLETED');
    expect(done.text).toBe('Six! Massive hit over long-on.');
  });

  it('recovers a job stuck in PROCESSING after a worker crash', async () => {
    await deliver(normal(2));
    const job = await prisma.commentary.findFirstOrThrow();
    await prisma.commentary.update({
      where: { id: job.id },
      data: {
        generationStatus: 'PROCESSING',
        attempts: 1,
        updatedAt: new Date(Date.now() - 120_000),
      },
    });
    const result = await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: () => undefined,
    });
    expect(result.completed).toBe(1);
    const row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('COMPLETED');
  });

  it('does not un-complete a job when the realtime publish throws', async () => {
    await deliver(normal(4));
    const result = await processPendingCommentary(prisma, {
      provider: new MockAIProvider(),
      publish: () => {
        throw new Error('redis down');
      },
    });
    expect(result.completed).toBe(1);
    const row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('COMPLETED');
    expect(row.text).toMatch(/Four!/);
  });

  it('keeps the ball event delivery independent of commentary generation', async () => {
    // A slow provider must not delay ball commits or WebSocket ball publication:
    // the outbox row is created in the same transaction, generation is a
    // separate pass triggered later.
    const before = Date.now();
    await deliver(normal(4));
    const elapsed = Date.now() - before;
    const row = await prisma.commentary.findFirstOrThrow();
    expect(row.generationStatus).toBe('PENDING');
    expect(elapsed).toBeLessThan(3000);
    expect(await prisma.commentary.count({ where: { generationStatus: 'COMPLETED' } })).toBe(0);
  });
});
