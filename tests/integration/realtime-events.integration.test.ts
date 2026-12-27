import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BallSocketEvent, ChatSocketEvent, CommentarySocketEvent } from '@krikbuzz/shared';
import { createTestPrisma, resetDatabase } from '../support/helpers.js';
import {
  connectClient,
  startTestRealtimeServer,
  waitUntil,
  type TestClient,
  type TestRealtimeServer,
} from '../support/realtime.js';
import type { PrismaClient } from '../../apps/server/src/generated/prisma/client.js';
import { processDelivery } from '../../apps/server/src/modules/simulator/delivery.service.js';
import { ensureDemoData } from '../../apps/server/src/modules/simulator/demo-data.js';
import { processPendingCommentary } from '../../apps/server/src/modules/ai-commentary/commentary.service.js';
import { setAIProviderForTests } from '../../apps/server/src/modules/ai/ai.registry.js';
import { MockAIProvider } from '../../apps/server/src/modules/ai/providers/mock.provider.js';

let prisma: PrismaClient;
const previousProvider = process.env.AI_PROVIDER;
let counter = 0;

beforeAll(() => {
  process.env.AI_PROVIDER = 'mock';
  prisma = createTestPrisma();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await ensureDemoData(prisma);
});

afterAll(async () => {
  if (previousProvider === undefined) delete process.env.AI_PROVIDER;
  else process.env.AI_PROVIDER = previousProvider;
  setAIProviderForTests(null);
  await prisma.$disconnect();
});

async function signup(port: number): Promise<{ token: string; userId: string; name: string }> {
  counter += 1;
  const name = `RT Fan ${counter}`;
  const res = await fetch(`http://127.0.0.1:${port}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      email: `rt-fan-${counter}@example.com`,
      password: 'SecurePassword123',
    }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id, name };
}

function postChat(port: number, token: string, message: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message }),
  });
}

const chats = (client: TestClient): ChatSocketEvent[] =>
  client.events.map((e) => e.event).filter((ev): ev is ChatSocketEvent => ev.type === 'chat');

const commentaries = (client: TestClient): CommentarySocketEvent[] =>
  client.events
    .map((e) => e.event)
    .filter((ev): ev is CommentarySocketEvent => ev.type === 'commentary');

describe('realtime chat and commentary over Redis + WebSocket', () => {
  let server: TestRealtimeServer;
  let closer: TestClient | null = null;

  async function start(): Promise<TestRealtimeServer> {
    return startTestRealtimeServer(prisma, { reconcileIntervalMs: 1000 });
  }

  async function cleanup(): Promise<void> {
    closer?.close();
    closer = null;
    if (server) await server.close();
  }

  it('broadcasts an approved chat message to clients on both instances without duplicates', async () => {
    server = await start();
    const second = await start();
    try {
      const fan = await signup(server.port);
      const a = await connectClient(server.port, 'demo', 0);
      const b = await connectClient(second.port, 'demo', 0);
      closer = a;
      await a.waitForStatus('live');
      await b.waitForStatus('live');

      const res = await postChat(server.port, fan.token, 'What a fantastic six!');
      expect(res.status).toBe(201);

      // Filter by the fan's user id so unrelated traffic on a shared Redis (e.g. a
      // running dev server publishing to match "demo") can't affect the assertion.
      const fromFan = (client: TestClient) =>
        chats(client).filter((e) => e.message.user.id === fan.userId);
      await waitUntil(() => fromFan(a).length === 1 && fromFan(b).length === 1, 3000);
      for (const client of [a, b]) {
        const event = fromFan(client)[0]!;
        expect(event.message).toMatchObject({
          matchId: 'demo',
          user: { id: fan.userId, name: fan.name },
          message: 'What a fantastic six!',
        });
        expect(event.message.id).toBeTruthy();
        expect(event.message).not.toHaveProperty('email');
        expect(event.message.user).not.toHaveProperty('email');
      }
      // Give Redis a moment to make sure no duplicate event arrives.
      await new Promise((r) => setTimeout(r, 200));
      expect(fromFan(a)).toHaveLength(1);
      expect(fromFan(b)).toHaveLength(1);
      b.close();
    } finally {
      await second.close();
      await cleanup();
    }
  });

  it('never broadcasts a rejected message', async () => {
    server = await start();
    try {
      const fan = await signup(server.port);
      const client = await connectClient(server.port, 'demo', 0);
      closer = client;
      await client.waitForStatus('live');

      const res = await postChat(server.port, fan.token, 'You are an idiot');
      expect(res.status).toBe(422);
      await new Promise((r) => setTimeout(r, 250));
      expect(chats(client).filter((e) => e.message.user.id === fan.userId)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('enforces the chat rate limit across two API instances (Redis-distributed)', async () => {
    server = await start();
    const second = await start();
    try {
      const fan = await signup(server.port);
      // 3 messages via instance A, 2 via instance B → 5 total allowed in the window.
      for (let i = 0; i < 3; i += 1) {
        expect((await postChat(server.port, fan.token, `A${i}`)).status).toBe(201);
      }
      for (let i = 0; i < 2; i += 1) {
        expect((await postChat(second.port, fan.token, `B${i}`)).status).toBe(201);
      }
      // 6th message on either instance is rejected by the shared Redis window.
      const sixthA = await postChat(server.port, fan.token, 'A-too-many');
      expect(sixthA.status).toBe(429);
      expect(((await sixthA.json()) as { error: { code: string } }).error.code).toBe(
        'CHAT_RATE_LIMITED',
      );
      const sixthB = await postChat(second.port, fan.token, 'B-too-many');
      expect(sixthB.status).toBe(429);
      expect(await prisma.chatMessage.count()).toBe(5);
    } finally {
      await second.close();
      await cleanup();
    }
  });

  it('broadcasts an AI commentary event after the job completes, leaving ball events unchanged', async () => {
    server = await start();
    try {
      const client = await connectClient(server.port, 'demo', 0);
      closer = client;
      await client.waitForStatus('live');

      const ball = await processDelivery(prisma, {
        matchId: 'demo',
        delivery: { kind: 'NORMAL', battingRuns: 4 },
      });
      await waitUntil(() => client.balls.some((b) => b.seq === ball.sequence), 3000);
      const ballEvent = client.events
        .map((e) => e.event)
        .find((ev): ev is BallSocketEvent => ev.type === 'ball' && ev.seq === ball.sequence)!;
      // Required ball envelope is unchanged.
      expect(Object.keys(ballEvent).sort()).toEqual(['ball', 'seq', 'type']);

      // Commentary is generated asynchronously, then published via Redis.
      const processed = await processPendingCommentary(prisma);
      expect(processed.completed).toBe(1);
      // Match on this delivery's sequence: a dev server sharing the same Redis
      // may publish commentary events for other deliveries of the demo match.
      await waitUntil(() => commentaries(client).some((e) => e.seq === ball.sequence), 3000);
      const event = commentaries(client).find((e) => e.seq === ball.sequence)!;
      expect(event).toMatchObject({ type: 'commentary', matchId: 'demo', seq: ball.sequence });
      expect(event.commentary).toMatch(/Four!/);
    } finally {
      await cleanup();
    }
  });

  it('ignores realtime events for clients subscribed to a different match', async () => {
    server = await start();
    try {
      const demo = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
      await prisma.match.create({
        data: {
          id: 'other',
          title: 'Other Match',
          status: 'UPCOMING',
          homeTeamId: demo.homeTeamId,
          awayTeamId: demo.awayTeamId,
        },
      });
      const fan = await signup(server.port);
      const otherClient = await connectClient(server.port, 'other', 0);
      closer = otherClient;
      await otherClient.waitForStatus('live');

      await postChat(server.port, fan.token, 'Only for the demo match');
      await new Promise((r) => setTimeout(r, 250));
      expect(chats(otherClient)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('still replays missed balls in order while chat events are enabled', async () => {
    server = await start();
    try {
      for (let i = 0; i < 3; i += 1) {
        await processDelivery(prisma, {
          matchId: 'demo',
          delivery: { kind: 'NORMAL', battingRuns: i + 1 },
        });
      }
      const client = await connectClient(server.port, 'demo', 0);
      closer = client;
      await client.waitForStatus('live');
      expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    } finally {
      await cleanup();
    }
  });

  it('keeps the global mock provider configured for worker default calls', async () => {
    server = await start();
    try {
      // startTestRealtimeServer → createApp(env) configures the mock provider
      // from AI_PROVIDER=mock; verify the default commentary pass works.
      await processDelivery(prisma, {
        matchId: 'demo',
        delivery: { kind: 'NORMAL', battingRuns: 6 },
      });
      const result = await processPendingCommentary(prisma);
      expect(result.completed).toBe(1);
      const row = await prisma.commentary.findFirstOrThrow();
      expect(row.provider).toBe('MOCK');
      expect(row.text).toMatch(/Six!/);
      expect(new MockAIProvider().model).toBe('mock-rules-v1');
    } finally {
      await cleanup();
    }
  });
});
