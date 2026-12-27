import {
  WS_EVENT_TYPES,
  type BallEvent,
  type BallFeedSocketEvent,
  type BallSocketEvent,
  type ChatMessageView,
  type ChatSocketEvent,
  type CommentarySocketEvent,
  type InningsSummarySocketEvent,
  type InningsSummaryView,
} from '@krikbuzz/shared';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * WebSocket URL for the realtime ball feed.
 *
 * - `NEXT_PUBLIC_WS_URL` (e.g. `wss://api.example.com`) always wins — set it
 *   when the API is served from a different origin than the web app.
 * - On loopback hosts (local dev and Playwright e2e, where Next.js runs on
 *   :3000 and the API on :4000 without a WebSocket proxy) the socket connects
 *   to the API port directly.
 * - Everywhere else (production behind a reverse proxy / load balancer) the
 *   socket is same-origin: `wss://<host>/ws`, routed to the API by the proxy.
 */
export function getWsBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL;
  if (configured) return configured.replace(/\/$/, '');
  if (typeof window === 'undefined') return 'ws://localhost:4000';
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const hostname = window.location.hostname;
  if (LOOPBACK_HOSTS.has(hostname) && window.location.port !== '4000') {
    return `${protocol}//${hostname}:4000`;
  }
  return `${protocol}//${window.location.host}`;
}

export function buildSocketUrl(matchId: string, since: number): string {
  return `${getWsBaseUrl()}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

export type LiveConnectionStatus =
  'connecting' | 'syncing' | 'live' | 'degraded' | 'reconnecting' | 'disconnected';

export interface SocketSnapshot {
  status: LiveConnectionStatus;
  /** Balls received via the socket, ascending by sequence, bounded. */
  balls: BallEvent[];
  lastSequence: number;
  /** Timestamp of the last ball event received (ms). */
  lastEventAt: number | null;
  /** Consecutive failed connection attempts (0 while connected). */
  reconnectAttempt: number;
  duplicateCount: number;
  gapRecoveries: number;
  highWater: number;
  /** Approved chat messages received over the socket, deduplicated by id, bounded. */
  chat: ChatMessageView[];
  /** AI commentary received over the socket, keyed by ball sequence. */
  commentary: Record<number, string>;
  /** AI innings summaries received over the socket, keyed by innings id. */
  summaries: Record<string, InningsSummaryView>;
}

const MAX_DISPLAYED_BALLS = 200;
const BASE_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const CURSOR_STORAGE_PREFIX = 'krikbuzz:lastSeq:';

/** Non-sensitive sequence cursor persisted in sessionStorage (never a secret). */
function readCursor(matchId: string): number | null {
  try {
    const raw = window.sessionStorage.getItem(CURSOR_STORAGE_PREFIX + matchId);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

function writeCursor(matchId: string, seq: number): void {
  try {
    window.sessionStorage.setItem(CURSOR_STORAGE_PREFIX + matchId, String(seq));
  } catch {
    // Storage may be unavailable (private mode); the cursor then lives in memory only.
  }
}

function isBallEvent(value: unknown): value is BallSocketEvent {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.type !== WS_EVENT_TYPES.ball) return false;
  if (typeof v.seq !== 'number' || !Number.isInteger(v.seq) || v.seq < 1) return false;
  if (!v.ball || typeof v.ball !== 'object') return false;
  const b = v.ball as Record<string, unknown>;
  return typeof b.id === 'string' && typeof b.sequence === 'number' && b.sequence === v.seq;
}

type SnapshotListener = (snapshot: SocketSnapshot, event: BallEvent | null) => void;

interface ClientEntry {
  client: MatchSocketClient;
  refs: number;
}

const registry = new Map<string, ClientEntry>();

/**
 * One WebSocket connection per match, shared by every component that calls
 * `subscribeToMatch`. Handles reconnection with exponential backoff + jitter,
 * sequence validation, duplicate suppression and gap detection.
 */
export class MatchSocketClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<SnapshotListener>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private closedByOwner = false;
  private snapshot: SocketSnapshot;
  private readonly matchId: string;
  /** Coalesces burst ball updates (e.g. a large replay) into one notify per frame. */
  private pendingEmit = false;
  private pendingBall: BallEvent | null = null;

  constructor(matchId: string) {
    this.matchId = matchId;
    const stored = typeof window !== 'undefined' ? readCursor(matchId) : null;
    this.snapshot = {
      status: 'connecting',
      balls: [],
      lastSequence: stored ?? 0,
      lastEventAt: null,
      reconnectAttempt: 0,
      duplicateCount: 0,
      gapRecoveries: 0,
      highWater: stored ?? 0,
      chat: [],
      commentary: {},
      summaries: {},
    };
  }

  getSnapshot(): SocketSnapshot {
    return this.snapshot;
  }

  addListener(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: BallEvent | null = null): void {
    for (const listener of this.listeners) listener(this.snapshot, event);
  }

  private update(patch: Partial<SocketSnapshot>, event: BallEvent | null = null): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.pendingBall = null;
    this.emit(event);
  }

  /** Queues a ball notification, coalescing rapid updates into one per frame. */
  private scheduleBallEmit(ball: BallEvent | null): void {
    this.pendingBall = ball;
    if (this.pendingEmit) return;
    this.pendingEmit = true;
    const flush = () => {
      this.pendingEmit = false;
      const pending = this.pendingBall;
      this.pendingBall = null;
      this.emit(pending);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
    else setTimeout(flush, 16);
  }

  connect(): void {
    if (this.closedByOwner) return;
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    const since = this.snapshot.lastSequence;
    const url = buildSocketUrl(this.matchId, since);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.update({
        status: 'syncing',
        reconnectAttempt: 0,
      });
    };

    ws.onmessage = (event: MessageEvent) => {
      this.handleMessage(event.data);
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.closedByOwner) {
        this.update({ status: 'disconnected' });
        return;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose follows and drives the reconnect.
    };
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: BallFeedSocketEvent;
    try {
      message = JSON.parse(raw) as BallFeedSocketEvent;
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;

    switch (message.type) {
      case WS_EVENT_TYPES.replay: {
        this.update({ status: 'syncing' });
        return;
      }
      case WS_EVENT_TYPES.subscribed: {
        const highWater = typeof message.highWater === 'number' ? message.highWater : 0;
        if (highWater < this.snapshot.lastSequence) {
          // The server's history is behind our cursor (e.g. database reset):
          // restart from the server's state rather than skipping balls.
          this.snapshot = {
            ...this.snapshot,
            lastSequence: highWater,
            highWater,
            balls: [],
          };
          writeCursor(this.matchId, highWater);
        } else {
          this.snapshot = { ...this.snapshot, highWater };
        }
        this.update({ status: message.degraded ? 'degraded' : 'live' });
        return;
      }
      case WS_EVENT_TYPES.ping: {
        try {
          this.ws?.send(JSON.stringify({ type: 'client_pong' }));
        } catch {
          // ignore
        }
        return;
      }
      case WS_EVENT_TYPES.error: {
        return;
      }
      case WS_EVENT_TYPES.ball: {
        if (!isBallEvent(message)) return;
        this.handleBall(message.ball);
        return;
      }
      case WS_EVENT_TYPES.chat: {
        this.handleChat(message as ChatSocketEvent);
        return;
      }
      case WS_EVENT_TYPES.commentary: {
        this.handleCommentary(message as CommentarySocketEvent);
        return;
      }
      case WS_EVENT_TYPES.summary: {
        this.handleSummary(message as InningsSummarySocketEvent);
        return;
      }
      default:
        return;
    }
  }

  private handleBall(ball: BallEvent): void {
    const seq = ball.sequence;
    if (seq <= this.snapshot.lastSequence) {
      // Duplicate (e.g. replayed after a reconnect that raced with a live send).
      this.snapshot = {
        ...this.snapshot,
        duplicateCount: this.snapshot.duplicateCount + 1,
      };
      this.scheduleBallEmit(null);
      return;
    }
    if (seq > this.snapshot.lastSequence + 1) {
      // Gap detected: never render across a gap. Drop the socket and reconnect
      // with `since = lastSequence` so the server replays the missing balls.
      this.update({ gapRecoveries: this.snapshot.gapRecoveries + 1 });
      const ws = this.ws;
      this.ws = null;
      try {
        ws?.close(4000, 'Sequence gap detected');
      } catch {
        // ignore
      }
      this.scheduleReconnect(0);
      return;
    }
    const balls = [...this.snapshot.balls, ball].slice(-MAX_DISPLAYED_BALLS);
    writeCursor(this.matchId, seq);
    this.snapshot = {
      ...this.snapshot,
      balls,
      lastSequence: seq,
      lastEventAt: Date.now(),
      status: this.snapshot.status === 'syncing' ? 'live' : this.snapshot.status,
    };
    this.scheduleBallEmit(ball);
  }

  private handleChat(event: ChatSocketEvent): void {
    const msg = event.message;
    if (
      !msg ||
      typeof msg.id !== 'string' ||
      typeof msg.message !== 'string' ||
      typeof msg.createdAt !== 'string' ||
      !msg.user ||
      typeof msg.user.id !== 'string' ||
      typeof msg.user.name !== 'string'
    ) {
      return;
    }
    if (this.snapshot.chat.some((m) => m.id === msg.id)) return; // duplicate
    const chat = [...this.snapshot.chat, msg]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .slice(-100);
    this.snapshot = { ...this.snapshot, chat };
    this.scheduleBallEmit(null);
  }

  private handleCommentary(event: CommentarySocketEvent): void {
    if (
      typeof event.seq !== 'number' ||
      !Number.isInteger(event.seq) ||
      typeof event.commentary !== 'string' ||
      !event.commentary.trim()
    ) {
      return;
    }
    if (event.matchId !== this.matchId) return;
    if (this.snapshot.commentary[event.seq]) return;
    const commentary = { ...this.snapshot.commentary, [event.seq]: event.commentary.trim() };
    this.snapshot = { ...this.snapshot, commentary };
    this.scheduleBallEmit(null);
  }

  private handleSummary(event: InningsSummarySocketEvent): void {
    const summary = event?.summary;
    if (
      !summary ||
      typeof summary.id !== 'string' ||
      typeof summary.inningsId !== 'string' ||
      typeof summary.summary !== 'string' ||
      !summary.summary.trim()
    ) {
      return;
    }
    if (event.matchId !== this.matchId) return;
    if (this.snapshot.summaries[summary.inningsId]?.status === 'COMPLETED') return;
    const summaries = { ...this.snapshot.summaries, [summary.inningsId]: summary };
    this.snapshot = { ...this.snapshot, summaries };
    this.scheduleBallEmit(null);
  }

  private scheduleReconnect(immediateDelay?: number): void {
    if (this.closedByOwner) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const attempt = this.snapshot.reconnectAttempt;
    // Exponential backoff with jitter: ~1s, 2s, 4s, 8s, 16s, capped at 30s.
    const exp = Math.min(
      MAX_RECONNECT_DELAY_MS,
      BASE_RECONNECT_DELAY_MS * 2 ** Math.min(attempt, 6),
    );
    const jitter = exp * (0.5 + Math.random() * 0.5);
    const delay = immediateDelay ?? jitter;
    this.update({
      status: attempt === 0 ? 'reconnecting' : 'reconnecting',
      reconnectAttempt: attempt + 1,
    });
    this.reconnectTimer = setTimeout(
      () => {
        this.reconnectTimer = null;
        this.connect();
      },
      Math.max(0, delay),
    );
  }

  /** Force an immediate reconnect (e.g. browser came back online or tab visible). */
  reconnectNow(): void {
    if (this.closedByOwner) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connect();
  }

  dispose(): void {
    this.closedByOwner = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close(1000, 'Client closed');
    } catch {
      // ignore
    }
    this.listeners.clear();
  }
}

export interface MatchSocketSubscription {
  client: MatchSocketClient;
  release: () => void;
}

/** Acquires the shared socket client for a match (ref-counted). */
export function acquireMatchSocket(matchId: string): MatchSocketSubscription {
  let entry = registry.get(matchId);
  if (!entry) {
    entry = { client: new MatchSocketClient(matchId), refs: 0 };
    registry.set(matchId, entry);
    entry.client.connect();
  }
  entry.refs += 1;
  const current = entry;
  return {
    client: current.client,
    release: () => {
      current.refs -= 1;
      if (current.refs <= 0) {
        current.client.dispose();
        registry.delete(matchId);
      }
    },
  };
}

/** Test helper: number of active shared sockets. */
export function activeSocketCount(): number {
  return registry.size;
}
