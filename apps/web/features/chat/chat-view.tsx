'use client';

import * as React from 'react';
import { MessageSquare, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { useAuth } from '@/hooks/use-auth';

export function ChatView() {
  const { user } = useAuth();

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Fan Chat</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Match-day conversation
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Chat with fellow fans in real time during the match. Messages are moderated so the
          conversation stays friendly for everyone.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="flex min-h-[520px] flex-col">
          <CardHeader className="flex-row items-center justify-between gap-2 border-b border-border">
            <div>
              <CardTitle className="text-sm">Live chat</CardTitle>
              <CardDescription>Demo match room</CardDescription>
            </div>
            <Badge variant="info">Phase 5</Badge>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-4 p-5">
            <div className="flex flex-1 items-center justify-center">
              <EmptyState
                className="w-full border-0 bg-transparent"
                icon={MessageSquare}
                title="No messages yet"
                description="Real-time fan chat opens in Phase 5. Messages will stream in as fans react to every ball."
              />
            </div>

            {/* Message composer — intentionally disabled until Phase 5 */}
            <form
              className="flex items-center gap-2 rounded-[14px] border border-border bg-surface-secondary/60 p-2"
              onSubmit={(e) => e.preventDefault()}
            >
              <label htmlFor="chat-message" className="sr-only">
                Message
              </label>
              <input
                id="chat-message"
                type="text"
                disabled
                placeholder={user ? 'Chat opens in Phase 5…' : 'Log in to join the chat'}
                className="h-10 flex-1 bg-transparent px-3 text-sm text-foreground placeholder:text-muted/70 focus:outline-none disabled:cursor-not-allowed"
              />
              <Button type="submit" size="icon" disabled aria-label="Send message">
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </form>
            <p className="text-xs text-muted">
              Rate limit: 5 messages per 10 seconds. Abusive messages are blocked by AI moderation.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
              Moderation feedback
            </CardTitle>
            <CardDescription>How your messages are treated.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">Clean messages</p>
                <p className="text-xs text-muted">Delivered instantly to everyone in the room.</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-live" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium text-foreground">Abusive messages</p>
                <p className="text-xs text-muted">Blocked before posting, with clear feedback.</p>
              </div>
            </div>
            <div className="rounded-[10px] border border-dashed border-border p-3 text-xs text-muted">
              Moderation results will appear here once chat is enabled.
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
