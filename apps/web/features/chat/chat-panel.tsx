'use client';

import * as React from 'react';
import Link from 'next/link';
import { MessageSquare, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { CHAT_MESSAGE_MAX_LENGTH } from '@krikbuzz/shared';
import { useAuth } from '@/hooks/use-auth';
import { useChat } from '@/hooks/use-chat';
import { ConnectionStatusBadge } from '@/features/matches/realtime-status';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  return parts
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

interface ChatPanelProps {
  matchId: string;
  /** Compact mode for the Match Centre sidebar. */
  compact?: boolean;
  /** Optional custom height class for the message list. */
  className?: string;
}

/**
 * Functional fan chat: approved messages from REST history + realtime socket,
 * moderation feedback (422), rate-limit feedback (429) and service errors (503).
 */
export function ChatPanel({ matchId, compact = false, className }: ChatPanelProps) {
  const { user, isLoading: authLoading } = useAuth();
  const isFan = user?.role === 'FAN';
  const chat = useChat(matchId, Boolean(user) && isFan);
  const [text, setText] = React.useState('');
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const atBottomRef = React.useRef(true);

  // Auto-scroll only when the user is already near the bottom (don't yank
  // them back while reading older messages).
  React.useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages.length]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (chat.isSending || !text.trim()) return;
    const ok = await chat.send(text);
    if (ok) {
      setText('');
      atBottomRef.current = true;
      // Jump to the newest message after our own approved message lands.
      requestAnimationFrame(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
    // On failure the text is preserved so the fan can revise it.
  };

  const error = chat.error;
  let errorNotice: { tone: string; title: string; detail: string } | null = null;
  if (error) {
    if (error.code === 'MESSAGE_REJECTED') {
      errorNotice = {
        tone: 'border-warning/40 bg-warning/10 text-warning',
        title: 'Message not posted',
        detail:
          "Your message doesn't meet our community guidelines. Please revise it and try again.",
      };
    } else if (error.code === 'CHAT_RATE_LIMITED') {
      errorNotice = {
        tone: 'border-warning/40 bg-warning/10 text-warning',
        title: 'Slow down a little',
        detail: `You can send 5 messages every 10 seconds. Try again in ${error.retryAfterSeconds ?? 10}s.`,
      };
    } else if (error.code === 'MODERATION_UNAVAILABLE') {
      errorNotice = {
        tone: 'border-live/40 bg-live/10 text-live',
        title: 'Chat moderation is temporarily unavailable',
        detail: "Your message wasn't posted. Please try again shortly.",
      };
    } else if (error.code === 'UNAUTHORIZED') {
      errorNotice = {
        tone: 'border-warning/40 bg-warning/10 text-warning',
        title: 'Session expired',
        detail: 'Please log in again to continue chatting.',
      };
    } else {
      errorNotice = {
        tone: 'border-live/40 bg-live/10 text-live',
        title: 'Message not sent',
        detail: error.message || 'Please try again.',
      };
    }
  }

  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <MessageSquare className="h-4 w-4 text-info" aria-hidden="true" />
            Fan chat
          </CardTitle>
          <CardDescription className="text-xs">Demo match room</CardDescription>
        </div>
        {isFan ? (
          <ConnectionStatusBadge status={chat.status} />
        ) : (
          <Badge variant="info">Moderated</Badge>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3 p-4">
        {authLoading ? (
          <div className="space-y-2" aria-hidden="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-3/4" />
          </div>
        ) : !user ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted">
              Log in to join the live conversation with fellow fans.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link href="/login">Log in</Link>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <Link href="/signup">Sign up</Link>
              </Button>
            </div>
          </div>
        ) : !isFan ? (
          <div className="flex items-start gap-2.5 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <p className="text-sm leading-relaxed text-muted">
              Admin accounts moderate the room but don&apos;t post as fans. Log in with a fan
              account to chat.
            </p>
          </div>
        ) : (
          <>
            <div
              ref={listRef}
              onScroll={onScroll}
              className={cn(
                'scrollbar-thin overflow-y-auto rounded-[10px] border border-border bg-surface-secondary/40 p-3',
                compact ? 'h-[260px]' : 'h-[380px]',
              )}
              aria-label="Chat messages"
              data-testid="chat-messages"
            >
              {chat.isLoading ? (
                <div className="space-y-2" aria-hidden="true">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-4/5" />
                  <Skeleton className="h-12 w-3/5" />
                </div>
              ) : chat.isError ? (
                <p className="text-sm text-muted">
                  Chat history could not be loaded. Live messages will still appear here.
                </p>
              ) : chat.messages.length === 0 ? (
                <EmptyState
                  className="border-0 bg-transparent py-6"
                  icon={MessageSquare}
                  title="No messages yet"
                  description="Be the first to react to the match. Messages are moderated before everyone sees them."
                />
              ) : (
                <ul className="space-y-2.5">
                  {chat.messages.map((m) => {
                    const mine = user.id === m.user.id;
                    return (
                      <li
                        key={m.id}
                        className={cn(
                          'flex items-start gap-2.5 rounded-[10px] border px-3 py-2',
                          mine ? 'border-accent/25 bg-accent/5' : 'border-border/70 bg-surface/60',
                        )}
                        data-testid="chat-message"
                        data-message-id={m.id}
                      >
                        <span
                          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[10px] font-bold text-muted"
                          aria-hidden="true"
                        >
                          {initials(m.user.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {m.user.name}
                            </span>
                            {mine && (
                              <span className="text-[10px] font-semibold text-accent">You</span>
                            )}
                            <span className="ml-auto shrink-0 text-[10px] text-muted">
                              {formatTime(m.createdAt)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-sm break-words text-foreground/90">
                            {m.message}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {errorNotice && (
              <div
                role="alert"
                className={cn('rounded-[10px] border px-3 py-2 text-xs', errorNotice.tone)}
                data-testid="chat-notice"
                data-code={error?.code}
              >
                <p className="font-semibold">{errorNotice.title}</p>
                <p className="mt-0.5 opacity-90">{errorNotice.detail}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex items-center gap-2" noValidate>
              <label htmlFor={`chat-input-${matchId}-${compact ? 'c' : 'f'}`} className="sr-only">
                Message
              </label>
              <input
                id={`chat-input-${matchId}-${compact ? 'c' : 'f'}`}
                type="text"
                value={text}
                maxLength={CHAT_MESSAGE_MAX_LENGTH}
                onChange={(e) => {
                  setText(e.target.value);
                  if (chat.error) chat.clearError();
                }}
                disabled={chat.isSending}
                placeholder="Say something about the match…"
                autoComplete="off"
                className="h-10 min-w-0 flex-1 rounded-[10px] border border-border bg-surface-secondary px-3 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 disabled:opacity-50"
              />
              <Button
                type="submit"
                size="icon"
                disabled={chat.isSending || text.trim().length === 0}
                aria-label="Send message"
                data-testid="chat-send"
              >
                <Send
                  className={cn('h-4 w-4', chat.isSending && 'animate-pulse')}
                  aria-hidden="true"
                />
              </Button>
            </form>
            <p className="flex items-center gap-1.5 text-[11px] text-muted">
              <ShieldCheck className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
              Messages are AI-moderated before posting · 5 messages per 10 seconds
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
