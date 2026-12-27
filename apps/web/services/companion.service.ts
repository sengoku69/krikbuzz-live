import {
  API_ROUTES,
  type AskHistoryMessage,
  type AskMatchResponse,
  type ChatMessageView,
  type ChatResponse,
  type CommentaryHistoryResponse,
} from '@krikbuzz/shared';
import { apiRequest } from './api-client';

/** Approved chat history (newest first), cursor paginated. */
export async function fetchChatHistory(
  matchId: string,
  options: { before?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<ChatResponse> {
  const params = new URLSearchParams();
  if (options.before) params.set('before', options.before);
  params.set('limit', String(options.limit ?? 50));
  return apiRequest<ChatResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    {
      signal: options.signal,
    },
  );
}

/** Submits a fan chat message (moderated server-side before it becomes public). */
export async function sendChatMessage(matchId: string, message: string): Promise<ChatMessageView> {
  const data = await apiRequest<{ message: ChatMessageView }>(API_ROUTES.chat(matchId), {
    method: 'POST',
    body: { message },
  });
  return data.message;
}

/** Asks the grounded match assistant a question. */
export async function askMatchQuestion(
  matchId: string,
  question: string,
  history?: AskHistoryMessage[],
): Promise<AskMatchResponse> {
  return apiRequest<AskMatchResponse>(API_ROUTES.ask(matchId), {
    method: 'POST',
    body: { question, ...(history && history.length > 0 ? { history } : {}) },
  });
}

/** Latest completed AI commentary lines for a match (ascending by sequence). */
export async function fetchCommentaryHistory(
  matchId: string,
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<CommentaryHistoryResponse> {
  const limit = options.limit ?? 50;
  return apiRequest<CommentaryHistoryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/commentary?limit=${limit}`,
    { signal: options.signal },
  );
}
