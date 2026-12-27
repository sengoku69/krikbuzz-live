import { createClient, type RedisClientType } from 'redis';
import { REDIS_CHANNELS } from '@krikbuzz/shared';
import { createModuleLogger } from '../config/logger.js';
import { parseRealtimeEvent, type RealtimeEvent } from './websocket.protocol.js';

const log = createModuleLogger('realtime-bus');

/**
 * Transport-agnostic ball event bus. Redis Pub/Sub is the production
 * implementation; unit tests can supply an in-memory double.
 */
export interface BallEventBus {
  /** Publishes a committed realtime event (ball, chat or commentary) for fan-out. */
  publish(matchId: string, event: RealtimeEvent): Promise<void>;
  /** Subscribes to all match realtime channels; handler is invoked per event. */
  subscribe(handler: (matchId: string, event: RealtimeEvent) => void): Promise<void>;
  isPublisherReady(): boolean;
  isSubscriberReady(): boolean;
  /** True when either connection is currently down. */
  isDegraded(): boolean;
  /** Gracefully closes publisher and subscriber connections. */
  close(): Promise<void>;
}

export interface RedisBusOptions {
  url: string;
  /** Injectable for tests (fake clients). */
  createClientFn?: typeof createClient;
  /** Worker processes only publish; skip the subscriber connection entirely. */
  publisherOnly?: boolean;
}

type Listener = (matchId: string, event: RealtimeEvent) => void;

function channelToMatchId(channel: string): string | null {
  const prefix = 'krikbuzz:match:';
  for (const suffix of [':balls', ':chat', ':commentary', ':summary']) {
    if (channel.startsWith(prefix) && channel.endsWith(suffix)) {
      return channel.slice(prefix.length, channel.length - suffix.length);
    }
  }
  return null;
}

/**
 * Redis Pub/Sub adapter with separate publisher and subscriber connections.
 *
 * - Publisher: used by the simulator worker after a ball transaction commits.
 * - Subscriber: one connection per API instance, pattern-subscribed to
 *   `krikbuzz:match:*:balls`, dispatching events to the local hub.
 * - Both connections reconnect automatically with backoff; readiness flags
 *   drive the DEGRADED realtime state while the database remains the source
 *   of truth for any missed event.
 */
export class RedisBallEventBus implements BallEventBus {
  private readonly url: string;
  private readonly createClientFn: typeof createClient;
  private readonly publisherOnly: boolean;
  private publisher: RedisClientType | null = null;
  private subscriber: RedisClientType | null = null;
  private handler: Listener | null = null;
  private closed = false;
  private publisherReady = false;
  private subscriberReady = false;
  private connectPromise: Promise<void> | null = null;

  constructor(options: RedisBusOptions) {
    this.url = options.url;
    this.createClientFn = options.createClientFn ?? createClient;
    this.publisherOnly = options.publisherOnly === true;
  }

  private reconnectDelay(retries: number): number {
    return Math.min(200 + retries * 200, 3000);
  }

  async start(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doStart();
    return this.connectPromise;
  }

  private async doStart(): Promise<void> {
    if (this.closed) return;
    const options = {
      url: this.url,
      socket: {
        reconnectStrategy: (retries: number) => this.reconnectDelay(retries),
        connectTimeout: 5000,
      },
    };

    this.publisher = this.createClientFn(options) as RedisClientType;
    this.publisher.on('ready', () => {
      this.publisherReady = true;
      log.info('Redis publisher ready');
    });
    this.publisher.on('end', () => {
      this.publisherReady = false;
    });
    this.publisher.on('error', (err: Error) => {
      this.publisherReady = false;
      log.warn({ err: err.message }, 'Redis publisher error');
    });

    if (this.publisherOnly) {
      try {
        await this.publisher.connect();
      } catch (err) {
        log.warn(
          { err: (err as Error).message },
          'Redis unavailable at startup — realtime publishing degraded; reconnecting in background',
        );
        void this.publisher?.connect().catch(() => undefined);
      }
      return;
    }

    this.subscriber = this.createClientFn(options) as RedisClientType;

    this.subscriber.on('ready', () => {
      this.subscriberReady = true;
      log.info('Redis subscriber ready');
    });
    this.subscriber.on('end', () => {
      this.subscriberReady = false;
    });
    this.subscriber.on('error', (err: Error) => {
      this.subscriberReady = false;
      log.warn({ err: err.message }, 'Redis subscriber error');
    });

    try {
      await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
      await Promise.all([
        this.subscriber.pSubscribe(REDIS_CHANNELS.matchBallsPattern, (message, channel) => {
          this.handleMessage(message, channel);
        }),
        this.subscriber.pSubscribe(REDIS_CHANNELS.matchChatPattern, (message, channel) => {
          this.handleMessage(message, channel);
        }),
        this.subscriber.pSubscribe(REDIS_CHANNELS.matchCommentaryPattern, (message, channel) => {
          this.handleMessage(message, channel);
        }),
        this.subscriber.pSubscribe(REDIS_CHANNELS.matchSummaryPattern, (message, channel) => {
          this.handleMessage(message, channel);
        }),
      ]);
      this.subscriberReady = true;
      log.info('Redis subscriber pattern-subscribed (balls, chat, commentary, summary)');
    } catch (err) {
      // Redis unavailable at boot must never stop the API server: the
      // simulator keeps persisting and clients recover via PostgreSQL.
      log.warn(
        { err: (err as Error).message },
        'Redis unavailable at startup — realtime degraded; reconnecting in background',
      );
      void this.publisher?.connect().catch(() => undefined);
      void this.subscriber?.connect().catch(() => undefined);
    }
  }

  private handleMessage(message: string, channel: string): void {
    const matchId = channelToMatchId(channel);
    if (!matchId) return;
    try {
      const parsed: unknown = JSON.parse(message);
      const event = parseRealtimeEvent(parsed);
      if (!event) return;
      this.handler?.(matchId, event);
    } catch {
      log.warn({ channel }, 'Ignoring malformed Redis realtime message');
    }
  }

  async publish(matchId: string, event: RealtimeEvent): Promise<void> {
    if (!this.publisher || !this.publisherReady) {
      log.debug({ matchId, type: event.type }, 'Redis publisher not ready — skipping publish');
      return;
    }
    const channel =
      event.type === 'ball'
        ? REDIS_CHANNELS.matchBalls(matchId)
        : event.type === 'chat'
          ? REDIS_CHANNELS.matchChat(matchId)
          : event.type === 'commentary'
            ? REDIS_CHANNELS.matchCommentary(matchId)
            : REDIS_CHANNELS.matchSummary(matchId);
    try {
      await this.publisher.publish(channel, JSON.stringify(event));
    } catch (err) {
      log.warn({ err: (err as Error).message, type: event.type }, 'Redis publish failed');
    }
  }

  async subscribe(handler: Listener): Promise<void> {
    this.handler = handler;
  }

  isPublisherReady(): boolean {
    return this.publisherReady;
  }

  isSubscriberReady(): boolean {
    return this.publisherOnly ? this.publisherReady : this.subscriberReady;
  }

  isDegraded(): boolean {
    return !this.publisherReady || (!this.publisherOnly && !this.subscriberReady);
  }

  async close(): Promise<void> {
    this.closed = true;
    this.handler = null;
    const clients = [this.publisher, this.subscriber].filter(Boolean) as RedisClientType[];
    await Promise.all(
      clients.map(async (client) => {
        try {
          if (client.isOpen) await client.quit();
        } catch {
          try {
            await client.disconnect();
          } catch {
            // ignore
          }
        }
      }),
    );
    this.publisher = null;
    this.subscriber = null;
    this.publisherReady = false;
    this.subscriberReady = false;
  }
}

export { channelToMatchId };
