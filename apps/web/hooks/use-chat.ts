'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ChatMessageView } from '@krikbuzz/shared';
import { useLiveMatchSocket, type LiveConnectionStatus } from '@/hooks/use-live-match-socket';
import { ApiError } from '@/services/api-client';
import { fetchChatHistory, sendChatMessage } from '@/services/companion.service';

export interface ChatErrorInfo {
  code: string;
  message: string;
  retryAfterSeconds?: number;
}

export interface UseChatResult {
  messages: ChatMessageView[];
  status: LiveConnectionStatus;
  isLoading: boolean;
  isError: boolean;
  isSending: boolean;
  error: ChatErrorInfo | null;
  clearError: () => void;
  send: (text: string) => Promise<boolean>;
}

function toErrorInfo(err: unknown): ChatErrorInfo {
  if (err instanceof ApiError) {
    return {
      code: err.code,
      message: err.message,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }
  return { code: 'UNKNOWN', message: 'Could not send your message. Please try again.' };
}

/**
 * Fan chat state for a match: REST history seed + realtime socket events
 * (reusing the shared MatchSocketClient — no extra connection) + submission
 * with moderation/rate-limit feedback. Messages are only added to the public
 * timeline after the server approves and persists them.
 */
export function useChat(matchId: string, enabled = true): UseChatResult {
  const socket = useLiveMatchSocket(matchId, enabled);
  const [locallySent, setLocallySent] = React.useState<ChatMessageView[]>([]);
  const [isSending, setIsSending] = React.useState(false);
  const [error, setError] = React.useState<ChatErrorInfo | null>(null);

  const historyQuery = useQuery({
    queryKey: ['chat-history', matchId],
    queryFn: ({ signal }) => fetchChatHistory(matchId, { limit: 50, signal }),
    enabled,
    staleTime: 0,
    retry: false,
  });

  // Chat events are not replayed by the socket (only balls are). When the
  // shared connection comes back to LIVE after a drop, refetch the approved
  // history so messages posted while we were offline are not missed.
  const refetchHistory = historyQuery.refetch;
  const everLiveRef = React.useRef(false);
  const lastStatusRef = React.useRef<LiveConnectionStatus>(socket.status);
  React.useEffect(() => {
    const prev = lastStatusRef.current;
    lastStatusRef.current = socket.status;
    if (socket.status !== 'live') return;
    if (everLiveRef.current && prev !== 'live') {
      void refetchHistory();
    }
    everLiveRef.current = true;
  }, [socket.status, refetchHistory]);

  const messages = React.useMemo(() => {
    const byId = new Map<string, ChatMessageView>();
    for (const m of historyQuery.data?.messages ?? []) byId.set(m.id, m);
    for (const m of locallySent) byId.set(m.id, m);
    for (const m of socket.chat) byId.set(m.id, m);
    return [...byId.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .slice(-200);
  }, [historyQuery.data, locallySent, socket.chat]);

  const send = React.useCallback(
    async (text: string): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed || isSending) return false;
      setError(null);
      setIsSending(true);
      try {
        const created = await sendChatMessage(matchId, trimmed);
        // The socket echo is deduplicated by message id; add locally too so the
        // message shows even if the socket is reconnecting.
        setLocallySent((prev) => [...prev.slice(-99), created]);
        return true;
      } catch (err) {
        setError(toErrorInfo(err));
        return false;
      } finally {
        setIsSending(false);
      }
    },
    [matchId, isSending],
  );

  const clearError = React.useCallback(() => setError(null), []);

  return {
    messages,
    status: socket.status,
    isLoading: historyQuery.isLoading,
    isError: historyQuery.isError,
    isSending,
    error,
    clearError,
    send,
  };
}
