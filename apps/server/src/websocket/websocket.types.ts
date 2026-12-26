import type { WebSocket } from 'ws';
import type { BallEvent } from '@krikbuzz/shared';
import type { ReplaySource } from './websocket.replay.js';
import type { BallEventBus } from './websocket.publisher.js';

export type ConnectionState = 'syncing' | 'live' | 'closed';

/**
 * Per-client ball feed state machine.
 *
 * Lifecycle: syncing (buffering live events while replaying from PostgreSQL)
 * → live (ordered, gap-recovering delivery) → closed.
 */
export interface BallFeedClient {
  id: string;
  ws: WebSocket;
  matchId: string;
  /** Sequence the client already has (from `since`). */
  since: number;
  /** Highest sequence successfully queued to this client. */
  lastSentSeq: number;
  state: ConnectionState;
  /** Live events received while syncing (bounded, sorted on drain). */
  buffer: BallEvent[];
  /** Heartbeat liveness flag (set on pong, cleared before ping). */
  isAlive: boolean;
  /** Sliding window of client message timestamps for abuse limiting. */
  messageTimes: number[];
  connectedAt: number;
  /** Number of balls delivered (for observability/tests). */
  deliveredCount: number;
  /** Set when the client fell too far behind and was disconnected. */
  closedForSlowness?: boolean;
  /** Ordered promise chain for this client (sync → live delivery). */
  chain: Promise<void>;
  /** True while the replay sync task is running (gap recovery is deferred to it). */
  syncing: boolean;
}

export interface HubStats {
  connectedClients: number;
  subscribedClients: number;
  degraded: boolean;
}

export interface HubOptions {
  /** PostgreSQL replay reader (injectable for tests). */
  replay: ReplaySource;
  /** Redis pub/sub adapter (injectable for tests). */
  bus: BallEventBus;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  reconcileIntervalMs?: number;
  /** Max events buffered while a connection is syncing. */
  maxSyncBuffer?: number;
  /** Max bytes queued on the socket before a client is treated as slow. */
  maxBufferedBytes?: number;
  /** Match existence check (injectable for tests). */
  matchExists?: (matchId: string) => Promise<boolean>;
}
