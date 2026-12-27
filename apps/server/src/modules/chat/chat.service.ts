import {
  CHAT_RATE_LIMIT_MAX_MESSAGES,
  CHAT_RATE_LIMIT_WINDOW_SECONDS,
  type ChatMessageView,
  type ChatResponse,
  type CreateChatMessageInput,
} from '@krikbuzz/shared';
import { getPrisma } from '../../lib/prisma.js';
import { incCounter } from '../../lib/metrics.js';
import { consumeRateLimit } from '../../lib/redis-commands.js';
import {
  AppError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
} from '../../utils/errors.js';
import { moderateChatMessage } from '../moderation/moderation.service.js';
import { emitRealtimeEvent } from '../../websocket/realtime-events.notifier.js';

export interface ChatUser {
  id: string;
  name: string;
}

export function toChatMessageView(row: {
  id: string;
  matchId: string;
  message: string;
  createdAt: Date;
  user: { id: string; name: string };
}): ChatMessageView {
  return {
    id: row.id,
    matchId: row.matchId,
    user: { id: row.user.id, name: row.user.name },
    message: row.message,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function assertMatchExists(matchId: string): Promise<{ id: string; status: string }> {
  const match = await getPrisma().match.findUnique({
    where: { id: matchId },
    select: { id: true, status: true },
  });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);
  return match;
}

/**
 * Submits a fan chat message:
 *   identity → validation (route) → Redis rate limit → AI moderation (fail
 *   closed) → persist APPROVED message → publish over Redis → return.
 * Rejected messages are never persisted or broadcast.
 */
export async function submitChatMessage(
  user: ChatUser,
  matchId: string,
  input: CreateChatMessageInput,
): Promise<ChatMessageView> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  // Distributed sliding-window rate limit (5 messages / 10 s per user).
  const limit = await consumeRateLimit(
    `krikbuzz:chat:rate:${user.id}`,
    CHAT_RATE_LIMIT_MAX_MESSAGES,
    CHAT_RATE_LIMIT_WINDOW_SECONDS * 1000,
  );
  if (!limit.allowed) {
    incCounter('krikbuzz_chat_rate_limited_total', 'Chat submissions rejected by rate limit');
    throw new RateLimitedError(
      'CHAT_RATE_LIMITED',
      'You are sending messages too quickly. Please try again shortly.',
      limit.retryAfterSeconds,
    );
  }

  // AI moderation — fail closed (throws 503 if the provider is unavailable).
  const moderation = await moderateChatMessage(input.message);
  if (!moderation.approved) {
    throw new AppError(
      422,
      'MESSAGE_REJECTED',
      'Your message does not meet our community guidelines.',
    );
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId: user.id,
      message: input.message,
      moderationStatus: 'APPROVED',
    },
    include: { user: { select: { id: true, name: true } } },
  });
  const view = toChatMessageView(created);
  incCounter('krikbuzz_chat_messages_approved_total', 'Chat messages approved and persisted');

  // Publish only after the commit. Realtime failures never fail the request.
  emitRealtimeEvent(matchId, { type: 'chat', message: view });

  return view;
}

export interface ChatHistoryOptions {
  before?: string;
  limit: number;
}

/**
 * Approved chat history for a match, newest first with cursor pagination.
 * Only APPROVED messages are ever returned.
 */
export async function listChatMessages(
  matchId: string,
  options: ChatHistoryOptions,
): Promise<ChatResponse> {
  const prisma = getPrisma();
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) throw new NotFoundError(`Match "${matchId}" not found`);

  let cursor: { id: string; createdAt: Date } | null = null;
  if (options.before) {
    cursor = await prisma.chatMessage.findFirst({
      where: { id: options.before, matchId, moderationStatus: 'APPROVED' },
      select: { id: true, createdAt: true },
    });
    if (!cursor) {
      throw new AppError(400, 'INVALID_CURSOR', 'Unknown or expired chat cursor.');
    }
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: 'APPROVED',
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: options.limit + 1,
    include: { user: { select: { id: true, name: true } } },
  });

  const hasMore = rows.length > options.limit;
  const messages = rows.slice(0, options.limit).map(toChatMessageView);
  return {
    matchId,
    messages,
    nextCursor: hasMore && messages.length > 0 ? messages[messages.length - 1]!.id : null,
    hasMore,
  };
}

export { ServiceUnavailableError };
