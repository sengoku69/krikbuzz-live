'use client';

import * as React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { ChatPanel } from '@/features/chat/chat-panel';
import { useLiveMatches } from '@/hooks/use-live-match';

export function ChatView() {
  const matchesQuery = useLiveMatches();
  const matches = matchesQuery.data ?? [];
  const match = matches.find((m) => m.status === 'LIVE') ?? matches[0] ?? null;
  const matchId = match?.id ?? 'demo';

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Fan Chat</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Match-day conversation
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Chat with fellow fans in real time during the match. Every message passes AI moderation
          before it becomes visible to the room, and the room is limited to 5 messages per fan every
          10 seconds.
        </p>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <ChatPanel matchId={matchId} className="min-h-[560px]" />

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <ShieldAlert className="h-4 w-4 text-warning" aria-hidden="true" />
                Moderation policy
              </CardTitle>
              <CardDescription>How messages are treated before posting.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium text-foreground">Cricket banter is welcome</p>
                  <p className="text-xs leading-relaxed text-muted">
                    Team rivalry, excitement, frustration and criticism of a shot or spell are all
                    fine.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-live" aria-hidden="true" />
                <div>
                  <p className="text-sm font-medium text-foreground">Abuse is blocked</p>
                  <p className="text-xs leading-relaxed text-muted">
                    Targeted insults, harassment, hate speech and threats are rejected before
                    posting and never shown to other fans.
                  </p>
                </div>
              </div>
              <div className="rounded-[10px] border border-dashed border-border p-3 text-xs leading-relaxed text-muted">
                Rejected messages return a clear notice so you can rephrase. If moderation is
                temporarily unavailable, messages are held back rather than posted unmoderated.
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Rate limit</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-muted">
              <p>
                <span className="font-semibold text-foreground">5 messages per 10 seconds</span> per
                fan. The limit is enforced across all servers with Redis.
              </p>
              <p>When you reach the limit, wait for the retry countdown before sending again.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
