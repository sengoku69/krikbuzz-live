import { describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { BallEvent, BallSocketEvent } from '@krikbuzz/shared';
import { BallFeedHub } from '../../apps/server/src/websocket/websocket.registry.js';
import type { ReplaySource } from '../../apps/server/src/websocket/websocket.replay.js';
import type { BallEventBus } from '../../apps/server/src/websocket/websocket.publisher.js';
import type { BallFeedClient } from '../../apps/server/src/websocket/websocket.types.js';

function makeBall(seq: number, overrides: Partial<BallEvent> = {}): BallEvent {
  return {
    id: `b${seq}`,
    matchId: 'demo',
    inningsId: 'i1',
    sequence: seq,
    cycleNumber: 1,
    overNumber: Math.ceil(seq / 6),
    deliveryNumber: ((seq - 1) % 6) + 1,
    battingRuns: 1,
    extras: 0,
    totalRuns: 1,
    isLegal: true,
    extraType: null,
    wicketType: null,
    strikerId: null,
    nonStrikerId: null,
    bowlerId: null,
    dismissedBatterId: null,
    label: '1',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeFakeSocket() {
  const sent: string[] = [];
  let closedWith: number | null = null;
  let terminated = false;
  let pings = 0;
  const ws = {
    readyState: 1,
    OPEN: 1,
    bufferedAmount: 0,
    send: (data: string) => sent.push(data),
    close: (code?: number) => {
      closedWith = code ?? 1000;
    },
    terminate: () => {
      terminated = true;
    },
    ping: () => {
      pings += 1;
    },
  } as unknown as WebSocket;
  return {
    ws,
    sent,
    get closedWith() {
      return closedWith;
    },
    get terminated() {
      return terminated;
    },
    get pings() {
      return pings;
    },
  };
}

function makeFakeBus() {
  let handler: ((matchId: string, event: BallSocketEvent) => void) | null = null;
  const bus: BallEventBus = {
    publish: async () => undefined,
    subscribe: async (h) => {
      handler = h;
    },
    isPublisherReady: () => true,
    isSubscriberReady: () => true,
    isDegraded: () => false,
    close: async () => undefined,
  };
  return {
    bus,
    deliver(matchId: string, ball: BallEvent) {
      handler?.(matchId, { type: 'ball', seq: ball.sequence, ball });
    },
  };
}

function makeReplay(initialBalls: BallEvent[]): ReplaySource & { balls: BallEvent[] } {
  const balls = [...initialBalls];
  return {
    balls,
    getHighWater: async (matchId) =>
      Math.max(0, ...balls.filter((b) => b.matchId === matchId).map((b) => b.sequence)),
    fetchRange: async (matchId, after, upTo, limit) =>
      balls
        .filter((b) => b.matchId === matchId && b.sequence > after && b.sequence <= upTo)
        .sort((a, b) => a.sequence - b.sequence)
        .slice(0, limit),
    matchExists: async (matchId) => matchId === 'demo' || matchId === 'other',
  };
}

function makeClient(
  socket: ReturnType<typeof makeFakeSocket>,
  matchId = 'demo',
  since = 0,
): BallFeedClient {
  return {
    id: 'client-1',
    ws: socket.ws,
    matchId,
    since,
    lastSentSeq: since,
    state: 'syncing',
    buffer: [],
    isAlive: true,
    messageTimes: [],
    connectedAt: Date.now(),
    deliveredCount: 0,
    chain: Promise.resolve(),
    syncing: false,
  };
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function ballSeqs(sent: string[]): number[] {
  return sent
    .map((raw) => JSON.parse(raw) as { type: string; seq?: number })
    .filter((m) => m.type === 'ball')
    .map((m) => m.seq!);
}

describe('BallFeedHub — out-of-order and duplicate handling', () => {
  it('fills a gap from the database before sending a later ball, then discards a late duplicate', async () => {
    const replay = makeReplay([1, 2, 3, 4, 5].map((n) => makeBall(n)));
    const { bus, deliver } = makeFakeBus();
    const hub = new BallFeedHub({
      replay,
      bus,
      reconcileIntervalMs: 60_000,
    });
    await hub.start();
    const socket = makeFakeSocket();
    const client = makeClient(socket);
    hub.addClient(client);

    // Sync: replay 1..5 persisted so far from the database.
    await tick(30);
    expect(client.state).toBe('live');
    expect(ballSeqs(socket.sent)).toEqual([1, 2, 3, 4, 5]);

    // Balls 6 and 7 are persisted during live play, but their live events
    // arrive OUT OF ORDER: 7 arrives before 6.
    replay.balls.push(makeBall(6), makeBall(7));
    deliver('demo', makeBall(7)); // seq 7 first
    deliver('demo', makeBall(6)); // seq 6 arrives late
    await tick(40);

    // Sequence 6 is recovered from the database before 7, and the late 6 is dropped.
    expect(ballSeqs(socket.sent)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const seqs = ballSeqs(socket.sent);
    expect(new Set(seqs).size).toBe(seqs.length);
    hub.closeAll();
  });

  it('ignores duplicate live events without re-delivering them', async () => {
    const all = [1, 2, 3].map((n) => makeBall(n));
    const { bus, deliver } = makeFakeBus();
    const hub = new BallFeedHub({ replay: makeReplay(all), bus, reconcileIntervalMs: 60_000 });
    await hub.start();
    const socket = makeFakeSocket();
    const client = makeClient(socket);
    hub.addClient(client);
    await tick(30);
    expect(ballSeqs(socket.sent)).toEqual([1, 2, 3]);

    deliver('demo', all[2]!);
    deliver('demo', all[2]!);
    deliver('demo', all[2]!);
    await tick(40);
    expect(ballSeqs(socket.sent)).toEqual([1, 2, 3]);
    hub.closeAll();
  });

  it('routes events only to clients of the matching match', async () => {
    const demoBalls = [1, 2].map((n) => makeBall(n, { matchId: 'demo' }));
    const otherBalls = [1, 2].map((n) => makeBall(n, { matchId: 'other' }));
    const { bus, deliver } = makeFakeBus();
    const hub = new BallFeedHub({
      replay: makeReplay([...demoBalls, ...otherBalls]),
      bus,
      reconcileIntervalMs: 60_000,
    });
    await hub.start();

    const demoSocket = makeFakeSocket();
    const otherSocket = makeFakeSocket();
    const demoClient = makeClient(demoSocket, 'demo');
    const otherClient = makeClient(otherSocket, 'other');
    hub.addClient(demoClient);
    hub.addClient(otherClient);
    await tick(30);

    deliver('demo', makeBall(3, { matchId: 'demo' }));
    deliver('other', makeBall(3, { matchId: 'other' }));
    await tick(40);

    expect(ballSeqs(demoSocket.sent)).toEqual([1, 2, 3]);
    expect(ballSeqs(otherSocket.sent)).toEqual([1, 2, 3]);
    // No ball from the other match leaked into either client.
    const leaked = demoSocket.sent.some((raw) => raw.includes('"matchId":"other"'));
    expect(leaked).toBe(false);
    hub.closeAll();
  });
});

describe('BallFeedHub — heartbeat', () => {
  it('pings alive clients, and terminates a client that misses the pong', async () => {
    const { bus } = makeFakeBus();
    const hub = new BallFeedHub({ replay: makeReplay([]), bus, reconcileIntervalMs: 60_000 });
    await hub.start();
    const socket = makeFakeSocket();
    const client = makeClient(socket);
    hub.addClient(client);
    await tick(30);

    // First sweep: alive → ping, mark not-alive.
    hub.heartbeatSweep(10_000);
    expect(socket.pings).toBe(1);
    expect(socket.terminated).toBe(false);
    expect(client.isAlive).toBe(false);
    // An application-level ping message is also queued.
    expect(socket.sent.some((raw) => JSON.parse(raw).type === 'ping')).toBe(true);

    // Client answers (pong handler sets isAlive=true) → next sweep pings again, no terminate.
    client.isAlive = true;
    hub.heartbeatSweep(10_000);
    expect(socket.pings).toBe(2);
    expect(socket.terminated).toBe(false);

    // Now the client stops answering: next sweep terminates it.
    hub.heartbeatSweep(10_000);
    expect(socket.terminated).toBe(true);
    hub.closeAll();
  });
});

describe('BallFeedHub — degraded state broadcasts', () => {
  it('notifies live clients when the realtime transport becomes degraded and recovers', async () => {
    const all = [makeBall(1)];
    const { bus } = makeFakeBus();
    const hub = new BallFeedHub({ replay: makeReplay(all), bus, reconcileIntervalMs: 60_000 });
    await hub.start();
    const socket = makeFakeSocket();
    const client = makeClient(socket);
    hub.addClient(client);
    await tick(30);

    hub.setDegraded(true);
    const degraded = socket.sent
      .map((raw) => JSON.parse(raw) as { type: string; degraded?: boolean })
      .filter((m) => m.type === 'subscribed');
    expect(degraded.at(-1)?.degraded).toBe(true);

    hub.setDegraded(false);
    const recovered = socket.sent
      .map((raw) => JSON.parse(raw) as { type: string; degraded?: boolean })
      .filter((m) => m.type === 'subscribed');
    expect(recovered.at(-1)?.degraded).toBe(false);
    expect(hub.stats()).toMatchObject({
      connectedClients: 1,
      subscribedClients: 1,
      degraded: false,
    });
    hub.closeAll();
  });
});
