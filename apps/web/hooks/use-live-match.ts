'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MatchSummary } from '@krikbuzz/shared';
import { fetchMatch, fetchMatches } from '@/services/matches.service';

/**
 * REST helpers for match data. Live match updates on the Match Centre are
 * driven by the native WebSocket feed (`useLiveMatchSocket`); these queries
 * provide the canonical server-computed baseline (scoreboard, batters, bowler,
 * result) and are refetched whenever a new ball arrives over the socket.
 */

/** Tracks whether the page is currently visible. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = React.useState(true);
  React.useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    onChange();
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

/**
 * Fetches a single match summary.
 * When `poll` is true (default), refreshes every 2s while visible — used for
 * list-style views. The Match Centre passes `poll: false` and refetches on
 * WebSocket ball events instead.
 */
export function useLiveMatch(matchId: string, options: { poll?: boolean } = {}) {
  const visible = usePageVisible();
  const poll = options.poll ?? true;
  return useQuery({
    queryKey: ['match', matchId],
    queryFn: ({ signal }) => fetchMatch(matchId, signal),
    refetchInterval: poll && visible ? 2000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}

/** Polls the match list (~2s) while visible (home page cards). */
export function useLiveMatches() {
  const visible = usePageVisible();
  return useQuery({
    queryKey: ['matches'],
    queryFn: ({ signal }) => fetchMatches(signal),
    refetchInterval: visible ? 2000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}

export type { MatchSummary };
