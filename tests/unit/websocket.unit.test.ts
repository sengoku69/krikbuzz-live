import { describe, expect, it } from 'vitest';
import {
  ballEvent,
  errorEvent,
  parseBallEvent,
  parseClientMessage,
  pingEvent,
  pongEvent,
  replayEvent,
  subscribedEvent,
} from '../../apps/server/src/websocket/websocket.protocol.js';
import { validateUpgradeRequest } from '../../apps/server/src/websocket/websocket.validation.js';
import type { BallEvent } from '@krikbuzz/shared';

const ball: BallEvent = {
  id: 'b1',
  matchId: 'demo',
  inningsId: 'i1',
  sequence: 7,
  cycleNumber: 1,
  overNumber: 1,
  deliveryNumber: 7,
  battingRuns: 4,
  extras: 0,
  totalRuns: 4,
  isLegal: true,
  extraType: null,
  wicketType: null,
  strikerId: 'p1',
  nonStrikerId: 'p2',
  bowlerId: 'p3',
  dismissedBatterId: null,
  label: '4',
  createdAt: new Date().toISOString(),
};

describe('WebSocket protocol', () => {
  it('builds the exact assignment ball envelope { type: "ball", seq, ball }', () => {
    const event = ballEvent(ball);
    expect(Object.keys(event).sort()).toEqual(['ball', 'seq', 'type']);
    expect(event.type).toBe('ball');
    expect(event.seq).toBe(7);
    expect(event.ball).toBe(ball);
  });

  it('parses valid ball events and rejects malformed ones', () => {
    expect(parseBallEvent(ballEvent(ball))).not.toBeNull();
    expect(parseBallEvent({ type: 'ball', seq: 7, ball: { ...ball, sequence: 8 } })).toBeNull();
    expect(parseBallEvent({ type: 'ball', seq: 0, ball })).toBeNull();
    expect(parseBallEvent({ type: 'ball', seq: 1.5, ball })).toBeNull();
    expect(parseBallEvent({ type: 'other', seq: 7, ball })).toBeNull();
    expect(parseBallEvent(null)).toBeNull();
    expect(parseBallEvent('nope')).toBeNull();
  });

  it('builds auxiliary events with stable shapes', () => {
    expect(subscribedEvent('demo', 3, 10, false)).toEqual({
      type: 'subscribed',
      matchId: 'demo',
      since: 3,
      highWater: 10,
      degraded: false,
    });
    expect(replayEvent('demo', 5, 6, 10)).toEqual({
      type: 'replay',
      matchId: 'demo',
      count: 5,
      from: 6,
      to: 10,
    });
    expect(errorEvent('BAD', 'bad')).toEqual({ type: 'error', code: 'BAD', message: 'bad' });
    expect(pingEvent().type).toBe('ping');
    expect(pongEvent().type).toBe('pong');
  });

  it('accepts only heartbeat messages from clients (read-only feed)', () => {
    expect(parseClientMessage('{"type":"client_pong"}')).toEqual({ type: 'client_pong' });
    expect(parseClientMessage('{"type":"ping"}')).toEqual({ type: 'ping' });
    expect(parseClientMessage('{"type":"simulate","action":"step"}')).toEqual({ type: 'unknown' });
    expect(parseClientMessage('not json')).toEqual({ type: 'unknown' });
  });
});

describe('WebSocket upgrade validation', () => {
  const origins = ['http://localhost:3000'];

  it('accepts /ws?matchId=demo&since=25', () => {
    expect(validateUpgradeRequest('/ws?matchId=demo&since=25', undefined, origins)).toEqual({
      ok: true,
      matchId: 'demo',
      since: 25,
    });
  });

  it('defaults since to 0 when omitted', () => {
    expect(validateUpgradeRequest('/ws?matchId=demo', undefined, origins)).toEqual({
      ok: true,
      matchId: 'demo',
      since: 0,
    });
  });

  it('rejects missing or invalid matchId', () => {
    for (const url of [
      '/ws',
      '/ws?since=1',
      '/ws?matchId=',
      '/ws?matchId=../x',
      '/ws?matchId=a%20b',
    ]) {
      const res = validateUpgradeRequest(url, undefined, origins);
      expect(res.ok, url).toBe(false);
    }
  });

  it('rejects negative, non-integer and malformed since', () => {
    for (const bad of ['-1', '1.5', 'abc', '1e3', 'NaN']) {
      const res = validateUpgradeRequest(`/ws?matchId=demo&since=${bad}`, undefined, origins);
      expect(res.ok, bad).toBe(false);
    }
  });

  it('rejects unknown endpoints, long URLs and disallowed origins', () => {
    expect(validateUpgradeRequest('/other?matchId=demo', undefined, origins).ok).toBe(false);
    const long = `/ws?matchId=demo&pad=${'x'.repeat(3000)}`;
    const longRes = validateUpgradeRequest(long, undefined, origins);
    expect(longRes.ok).toBe(false);
    if (!longRes.ok) expect(longRes.status).toBe(414);
    const badOrigin = validateUpgradeRequest('/ws?matchId=demo', 'http://evil.example', origins);
    expect(badOrigin.ok).toBe(false);
    if (!badOrigin.ok) expect(badOrigin.status).toBe(403);
    expect(validateUpgradeRequest('/ws?matchId=demo', 'http://localhost:3000', origins).ok).toBe(
      true,
    );
  });
});
