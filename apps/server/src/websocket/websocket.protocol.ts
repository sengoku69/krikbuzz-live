import type {
  BallEvent,
  BallSocketEvent,
  ErrorSocketEvent,
  PingSocketEvent,
  PongSocketEvent,
  ReplaySocketEvent,
  SubscribedSocketEvent,
} from '@krikbuzz/shared';
import { WS_EVENT_TYPES } from '@krikbuzz/shared';

/** Server → client ball event: the assignment's exact envelope. */
export function ballEvent(ball: BallEvent): BallSocketEvent {
  return { type: 'ball', seq: ball.sequence, ball };
}

export function subscribedEvent(
  matchId: string,
  since: number,
  highWater: number,
  degraded: boolean,
): SubscribedSocketEvent {
  return { type: 'subscribed', matchId, since, highWater, degraded };
}

export function replayEvent(
  matchId: string,
  count: number,
  from: number,
  to: number,
): ReplaySocketEvent {
  return { type: 'replay', matchId, count, from, to };
}

export function errorEvent(code: string, message: string): ErrorSocketEvent {
  return { type: 'error', code, message };
}

export function pingEvent(): PingSocketEvent {
  return { type: 'ping', ts: Date.now() };
}

export function pongEvent(): PongSocketEvent {
  return { type: 'pong', ts: Date.now() };
}

export function serialize(message: unknown): string {
  return JSON.stringify(message);
}

/**
 * Validates a ball event parsed from Redis or the wire. Returns the event
 * when it has the required `{ type: 'ball', seq, ball }` shape, otherwise null.
 */
export function parseBallEvent(raw: unknown): BallSocketEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.type !== WS_EVENT_TYPES.ball) return null;
  if (typeof obj.seq !== 'number' || !Number.isInteger(obj.seq) || obj.seq < 1) return null;
  const ball = obj.ball;
  if (!ball || typeof ball !== 'object') return null;
  const b = ball as Record<string, unknown>;
  if (typeof b.id !== 'string' || typeof b.sequence !== 'number') return null;
  if (b.sequence !== obj.seq) return null;
  return obj as unknown as BallSocketEvent;
}

/**
 * Parses a client → server message. The ball feed is read-only; the only
 * client messages accepted are heartbeat replies (`client_pong`) and `ping`.
 */
export function parseClientMessage(
  data: string,
): { type: 'client_pong' } | { type: 'ping' } | { type: 'unknown' } {
  try {
    const parsed: unknown = JSON.parse(data);
    if (!parsed || typeof parsed !== 'object') return { type: 'unknown' };
    const type = (parsed as { type?: unknown }).type;
    if (type === 'client_pong') return { type: 'client_pong' };
    if (type === 'ping') return { type: 'ping' };
    return { type: 'unknown' };
  } catch {
    return { type: 'unknown' };
  }
}
