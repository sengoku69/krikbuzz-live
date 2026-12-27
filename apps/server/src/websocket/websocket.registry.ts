import type { BallEvent, BallSocketEvent } from '@krikbuzz/shared';
import type { RealtimeEvent } from './websocket.protocol.js';
import { ballEvent, serialize } from './websocket.protocol.js';
import type { BallFeedClient, HubOptions, HubStats } from './websocket.types.js';
import { REPLAY_BATCH_SIZE } from './websocket.replay.js';
import type { BallEventBus } from './websocket.publisher.js';
import { createModuleLogger } from '../config/logger.js';
import { incCounter, setGauge, observeSeconds } from '../lib/metrics.js';

const log = createModuleLogger('realtime-hub');

/**
 * BallFeedHub — owns every WebSocket connection and guarantees ordered,
 * gap-free, duplicate-free ball delivery per client.
 *
 * Sync algorithm (per connection):
 *   1. Client is registered in `syncing` state before any live event can be
 *      delivered to it (the hub is already subscribed to the bus).
 *   2. Read the database high-water sequence (read AFTER registration, so any
 *      ball committed later is also published to the bus and buffered).
 *   3. Replay persisted balls `(since, highWater]` in bounded ascending batches.
 *   4. Drain live events buffered during replay in sequence order, recovering
 *      any missing sequence from PostgreSQL.
 *   5. Switch to `live`: every incoming event is checked against `lastSentSeq`
 *      — duplicates are dropped, gaps are filled from PostgreSQL, in-order
 *      events are sent immediately.
 *   6. A periodic reconciliation compares `lastSentSeq` with the database
 *      high-water mark for each match, recovering any event whose Redis
 *      publication was lost (e.g. during a Redis outage).
 */
export class BallFeedHub {
  private readonly clients = new Map<string, BallFeedClient>();
  private readonly byMatch = new Map<string, Set<BallFeedClient>>();
  private readonly options: HubOptions;
  private reconcileTimer: NodeJS.Timeout | null = null;
  private started = false;
  private degraded = false;

  constructor(options: HubOptions) {
    this.options = options;
  }

  get bus(): BallEventBus {
    return this.options.bus;
  }

  /** Reads the client state through a function so TS does not narrow it across awaits. */
  private isClosed(client: BallFeedClient): boolean {
    return client.state === 'closed';
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.options.bus.subscribe((matchId, event) => {
      if (event.type === 'ball') this.deliverLive(matchId, event);
      else this.broadcastRealtime(matchId, event);
    });
    const reconcileMs = this.options.reconcileIntervalMs ?? 5000;
    this.reconcileTimer = setInterval(() => {
      void this.reconcileAll();
    }, reconcileMs);
    this.reconcileTimer.unref?.();
  }

  /** Registers a new client and begins its sync (replay + buffer drain). */
  addClient(client: BallFeedClient): void {
    this.clients.set(client.id, client);
    let set = this.byMatch.get(client.matchId);
    if (!set) {
      set = new Set();
      this.byMatch.set(client.matchId, set);
    }
    set.add(client);
    incCounter('krikbuzz_ws_connections_total', 'Total WebSocket connections accepted');
    setGauge(
      'krikbuzz_ws_connections_active',
      'Currently connected WebSocket clients',
      this.clients.size,
    );
    // Start the sync on the client's ordered chain.
    client.syncing = true;
    client.chain = client.chain
      .then(() => this.syncClient(client))
      .catch((err) => {
        log.warn(
          { clientId: client.id, matchId: client.matchId, err: (err as Error).message },
          'Replay sync failed — will retry via reconciliation',
        );
      })
      .finally(() => {
        client.syncing = false;
      });
  }

  removeClient(client: BallFeedClient): void {
    const wasActive = client.state !== 'closed';
    client.state = 'closed';
    this.clients.delete(client.id);
    const set = this.byMatch.get(client.matchId);
    if (set) {
      set.delete(client);
      if (set.size === 0) this.byMatch.delete(client.matchId);
    }
    if (wasActive) {
      incCounter('krikbuzz_ws_disconnections_total', 'Total WebSocket disconnections');
      setGauge(
        'krikbuzz_ws_connections_active',
        'Currently connected WebSocket clients',
        this.clients.size,
      );
    }
  }

  getClient(clientId: string): BallFeedClient | undefined {
    return this.clients.get(clientId);
  }

  /** Number of clients currently attached to a match (any state). */
  clientsForMatch(matchId: string): BallFeedClient[] {
    return [...(this.byMatch.get(matchId) ?? [])];
  }

  setDegraded(degraded: boolean): void {
    if (this.degraded !== degraded) {
      log.info({ degraded }, degraded ? 'Realtime degraded' : 'Realtime recovered');
      // Tell live clients about the state change so the UI can show DEGRADED
      // or return to LIVE without reconnecting.
      for (const client of this.clients.values()) {
        if (client.state !== 'live') continue;
        this.sendRaw(
          client,
          serialize({
            type: 'subscribed',
            matchId: client.matchId,
            since: client.since,
            highWater: client.lastSentSeq,
            degraded,
          }),
        );
      }
    }
    this.degraded = degraded;
  }

  stats(): HubStats {
    let subscribed = 0;
    for (const c of this.clients.values()) if (c.state === 'live') subscribed += 1;
    return {
      connectedClients: this.clients.size,
      subscribedClients: subscribed,
      degraded: this.degraded || this.options.bus.isDegraded(),
    };
  }

  /** Sends a serialized message if the socket is still open and healthy. */
  private sendRaw(client: BallFeedClient, payload: string): boolean {
    const ws = client.ws;
    if (client.state === 'closed' || ws.readyState !== ws.OPEN) return false;
    const maxBytes = this.options.maxBufferedBytes ?? 1024 * 1024;
    if (ws.bufferedAmount > maxBytes) {
      client.closedForSlowness = true;
      log.warn(
        { clientId: client.id, matchId: client.matchId, buffered: ws.bufferedAmount },
        'Slow WebSocket consumer — closing connection',
      );
      try {
        ws.close(1013, 'Slow consumer');
      } catch {
        ws.terminate();
      }
      client.state = 'closed';
      return false;
    }
    try {
      ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  /** Queues a task on the client's ordered chain. */
  private enqueue(client: BallFeedClient, task: () => Promise<void> | void): void {
    client.chain = client.chain.then(task).catch((err) => {
      log.warn(
        { clientId: client.id, matchId: client.matchId, err: (err as Error).message },
        'Ball delivery task failed',
      );
    });
  }

  /** Sends one ball event, enforcing strictly increasing sequences. */
  private sendBall(client: BallFeedClient, event: BallSocketEvent): boolean {
    if (client.state === 'closed') return false;
    if (event.seq <= client.lastSentSeq) return true; // duplicate — drop
    const ok = this.sendRaw(client, serialize(event));
    if (ok) {
      client.lastSentSeq = event.seq;
      client.deliveredCount += 1;
      incCounter(
        'krikbuzz_ws_ball_events_delivered_total',
        'Ball events sent to WebSocket clients',
      );
      const sentAt = Date.parse(event.ball.createdAt);
      if (Number.isFinite(sentAt)) {
        const ageSeconds = Math.max(0, (Date.now() - sentAt) / 1000);
        observeSeconds(
          'krikbuzz_ball_delivery_latency_seconds',
          'Age of a ball when delivered to a WebSocket client (commit → send)',
          ageSeconds,
        );
      }
    }
    return ok;
  }

  /**
   * Fetches persisted balls in `(after, upTo]` in bounded ascending batches
   * and sends each in order, deduplicating against `lastSentSeq`.
   */
  private async sendRange(client: BallFeedClient, after: number, upTo: number): Promise<number> {
    let cursor = after;
    let sent = 0;
    // Bounded batches (REPLAY_BATCH_SIZE rows per query) keep memory flat while
    // still delivering every missed ball up to the high-water mark — a replay
    // must never stop early, otherwise the next live ball would be a gap.
    while (cursor < upTo && !this.isClosed(client)) {
      const batch = await this.options.replay.fetchRange(
        client.matchId,
        cursor,
        upTo,
        REPLAY_BATCH_SIZE,
      );
      if (batch.length === 0) break;
      for (const ball of batch) {
        if (this.isClosed(client)) break;
        if (ball.sequence <= client.lastSentSeq) continue;
        if (!this.sendBall(client, ballEvent(ball))) break;
        sent += 1;
      }
      const last = batch[batch.length - 1]!;
      if (last.sequence <= cursor) break;
      cursor = last.sequence;
      if (batch.length < REPLAY_BATCH_SIZE) break;
      // Yield to the event loop between batches so large replays never block
      // heartbeats or other clients.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return sent;
  }

  /** Replays persisted balls after `since` up to the high-water mark, then goes live. */
  private async syncClient(client: BallFeedClient): Promise<void> {
    if (this.isClosed(client)) return;

    // The hub is already subscribed to the bus, so every ball committed from
    // now on will either be persisted at or below highWater (replayed from the
    // database) or delivered live and buffered until the drain below.
    const highWater = await this.options.replay.getHighWater(client.matchId);
    if (this.isClosed(client)) return;

    const pending = highWater - client.lastSentSeq;
    if (pending > 0) {
      const from = client.lastSentSeq + 1;
      const to = highWater;
      incCounter('krikbuzz_ws_replays_total', 'Number of missed-ball replays started');
      this.sendRaw(
        client,
        serialize({ type: 'replay', matchId: client.matchId, count: pending, from, to }),
      );
      const sent = await this.sendRange(client, client.lastSentSeq, highWater);
      if (sent > 0) {
        incCounter(
          'krikbuzz_ws_replayed_balls_total',
          'Total balls replayed from PostgreSQL to reconnecting clients',
          undefined,
          sent,
        );
      }
      log.info(
        { clientId: client.id, matchId: client.matchId, since: client.since, highWater, sent },
        'Replay completed',
      );
    }

    if (this.isClosed(client)) return;
    client.state = 'live';
    this.sendRaw(
      client,
      serialize({
        type: 'subscribed',
        matchId: client.matchId,
        since: client.since,
        highWater,
        degraded: this.degraded || this.options.bus.isDegraded(),
      }),
    );

    // Drain events that arrived while replaying.
    if (client.buffer.length > 0) {
      const buffered = client.buffer
        .splice(0, client.buffer.length)
        .sort((a, b) => a.sequence - b.sequence);
      for (const ball of buffered) {
        if (this.isClosed(client)) break;
        await this.processLive(client, ballEvent(ball));
      }
    }
  }

  /**
   * Broadcasts a non-ball realtime event (chat message or commentary) to every
   * local client of the match. Ball sequence/replay logic is untouched.
   */
  private broadcastRealtime(matchId: string, event: RealtimeEvent): void {
    const set = this.byMatch.get(matchId);
    if (!set || set.size === 0) return;
    const payload = serialize(event);
    for (const client of set) {
      if (client.state === 'closed') continue;
      this.sendRaw(client, payload);
    }
  }

  /** Handles a live event from the bus for every client of the match. */
  deliverLive(matchId: string, event: BallSocketEvent): void {
    const set = this.byMatch.get(matchId);
    if (!set || set.size === 0) return;
    for (const client of set) {
      if (client.state === 'closed') continue;
      if (client.state === 'syncing') {
        const maxBuffer = this.options.maxSyncBuffer ?? 500;
        if (client.buffer.length >= maxBuffer) {
          // Cannot keep up even during sync: close and let the client reconnect.
          client.closedForSlowness = true;
          try {
            client.ws.close(1013, 'Replay buffer overflow');
          } catch {
            client.ws.terminate();
          }
          client.state = 'closed';
          continue;
        }
        client.buffer.push(event.ball);
        continue;
      }
      // Live: enqueue on the ordered chain to preserve order and recover gaps.
      this.enqueue(client, () => this.processLive(client, event));
    }
  }

  /**
   * Live event processing for one client: drops duplicates, fills gaps from
   * PostgreSQL, and sends in-order events immediately.
   */
  private async processLive(client: BallFeedClient, event: BallSocketEvent): Promise<void> {
    if (this.isClosed(client) || client.syncing) return;
    if (event.seq <= client.lastSentSeq) return; // duplicate

    if (event.seq > client.lastSentSeq + 1) {
      // Sequence gap: recover the missing events from the database first.
      const gapFrom = client.lastSentSeq + 1;
      const gapTo = event.seq - 1;
      incCounter('krikbuzz_ws_sequence_gaps_total', 'Sequence gaps detected on live delivery');
      log.warn(
        { clientId: client.id, matchId: client.matchId, expected: gapFrom, received: event.seq },
        'Sequence gap detected — recovering from database',
      );
      await this.sendRange(client, client.lastSentSeq, gapTo);
    }

    if (event.seq === client.lastSentSeq + 1) {
      this.sendBall(client, event);
    }
    // If the sequence is still not contiguous (DB fetch failed), do not
    // advance; reconciliation will retry from the persisted state.
  }

  /**
   * Periodic database reconciliation: for every match with live clients,
   * compares the persisted high-water mark with each client's cursor and
   * recovers anything missed (lost Redis publish, Redis outage, failed gap
   * recovery). Also sends a fresh `subscribed` state update when the degraded
   * flag changes so clients can reflect recovery.
   */
  async reconcileAll(): Promise<void> {
    for (const [matchId, set] of this.byMatch) {
      if (set.size === 0) continue;
      let highWater: number;
      try {
        highWater = await this.options.replay.getHighWater(matchId);
      } catch {
        continue;
      }
      for (const client of set) {
        if (client.state !== 'live') continue;
        if (highWater > client.lastSentSeq) {
          const from = client.lastSentSeq + 1;
          this.enqueue(client, async () => {
            if (client.state !== 'live') return;
            const sent = await this.sendRange(client, client.lastSentSeq, highWater);
            if (sent > 0) {
              log.info(
                { clientId: client.id, matchId, from, to: client.lastSentSeq, sent },
                'Reconciled missed balls from database',
              );
            }
          });
        }
      }
    }
  }

  /** Heartbeat sweep: pings clients, terminates unresponsive ones. */
  heartbeatSweep(heartbeatTimeoutMs: number): void {
    for (const client of this.clients.values()) {
      if (client.state === 'closed') continue;
      if (!client.isAlive) {
        log.info(
          { clientId: client.id, matchId: client.matchId },
          'Heartbeat timeout — terminating connection',
        );
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      client.isAlive = false;
      try {
        client.ws.ping();
      } catch {
        // ignore
      }
      // Application-level ping so browsers/clients can also observe liveness.
      this.sendRaw(client, serialize({ type: 'ping', ts: Date.now() }));
    }
    void heartbeatTimeoutMs;
  }

  /** Closes every connection (graceful shutdown). */
  closeAll(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    for (const client of [...this.clients.values()]) {
      try {
        client.ws.close(1001, 'Server shutting down');
      } catch {
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
      }
      client.state = 'closed';
    }
    this.clients.clear();
    this.byMatch.clear();
  }
}

export type { BallEvent };
