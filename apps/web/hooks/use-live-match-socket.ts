'use client';

import * as React from 'react';
import type { BallEvent, ChatMessageView, InningsSummaryView } from '@krikbuzz/shared';
import {
  acquireMatchSocket,
  type LiveConnectionStatus,
  type MatchSocketClient,
  type SocketSnapshot,
} from '@/services/realtime';

export type { LiveConnectionStatus };

export interface LiveMatchSocketState {
  status: LiveConnectionStatus;
  /** Socket-delivered balls, ascending by sequence, bounded to the latest 200. */
  balls: BallEvent[];
  /** Latest committed sequence the client has processed. */
  lastSequence: number;
  /** Persisted high-water sequence reported by the server on sync. */
  highWater: number;
  lastEventAt: number | null;
  reconnectAttempt: number;
  duplicateCount: number;
  gapRecoveries: number;
  /** Approved chat messages received over the socket (deduplicated, bounded). */
  chat: ChatMessageView[];
  /** AI commentary received over the socket, keyed by ball sequence. */
  commentary: Record<number, string>;
  /** AI innings summaries received over the socket, keyed by innings id. */
  summaries: Record<string, InningsSummaryView>;
  /** Ask the socket to reconnect immediately (used on tab focus / online events). */
  reconnectNow: () => void;
}

const INITIAL_SNAPSHOT: SocketSnapshot = {
  status: 'connecting',
  balls: [],
  lastSequence: 0,
  lastEventAt: null,
  reconnectAttempt: 0,
  duplicateCount: 0,
  gapRecoveries: 0,
  highWater: 0,
  chat: [],
  commentary: {},
  summaries: {},
};

/**
 * Realtime ball feed for a match over native WebSockets.
 *
 * Connects to `/ws?matchId=:id&since=:lastSequence`, validates every event,
 * ignores duplicates, detects sequence gaps (forcing a replay reconnect),
 * reconnects with exponential backoff + jitter, and reconnects promptly when
 * the browser regains network connectivity or the tab becomes visible.
 *
 * Components read `snapshot.balls` directly; per-ball updates notify a
 * single shared client rather than re-rendering unrelated parts of the app.
 */
export function useLiveMatchSocket(matchId: string, enabled = true): LiveMatchSocketState {
  const [snapshot, setSnapshot] = React.useState<SocketSnapshot>(INITIAL_SNAPSHOT);
  const clientRef = React.useRef<MatchSocketClient | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    const { client, release } = acquireMatchSocket(matchId);
    clientRef.current = client;
    const unsubscribe = client.addListener((next) => setSnapshot({ ...next }));

    const onOnline = () => client.reconnectNow();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') client.reconnectNow();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      release();
      clientRef.current = null;
    };
  }, [matchId, enabled]);

  const reconnectNow = React.useCallback(() => {
    clientRef.current?.reconnectNow();
  }, []);

  return {
    status: snapshot.status,
    balls: snapshot.balls,
    lastSequence: snapshot.lastSequence,
    highWater: snapshot.highWater,
    lastEventAt: snapshot.lastEventAt,
    reconnectAttempt: snapshot.reconnectAttempt,
    duplicateCount: snapshot.duplicateCount,
    gapRecoveries: snapshot.gapRecoveries,
    chat: snapshot.chat,
    commentary: snapshot.commentary,
    summaries: snapshot.summaries,
    reconnectNow,
  };
}
