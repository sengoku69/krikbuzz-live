'use client';

import * as React from 'react';
import { Medal, Trophy } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/shared/states';
import { cn } from '@/lib/utils';

export function LeaderboardView() {
  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Leaderboard</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Top predictors
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Rankings are calculated from prediction points across the match. Exact bucket hits earn 10
          points and adjacent buckets earn 3.
        </p>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
              Current match ranking
            </CardTitle>
            <CardDescription>Updates live after every scored over.</CardDescription>
          </div>
          <Badge variant="info">Phase 4</Badge>
        </CardHeader>
        <CardContent>
          {/* Table header — structure matches the future live leaderboard */}
          <div className="hidden grid-cols-[64px_1fr_repeat(4,96px)] items-center gap-3 border-b border-border px-3 pb-2 text-[11px] font-semibold tracking-wider text-muted uppercase sm:grid">
            <span>Rank</span>
            <span>Fan</span>
            <span className="text-right">Points</span>
            <span className="text-right">Predictions</span>
            <span className="text-right">Exact</span>
            <span className="text-right">Adjacent</span>
          </div>
          <EmptyState
            className="mt-4 border-0 bg-transparent py-10"
            icon={Medal}
            title="Leaderboard is warming up"
            description="Rankings, usernames, points and prediction statistics will appear here once over predictions start being scored in Phase 4."
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** Skeleton row used by future live leaderboard updates. */
export function LeaderboardRowSkeleton() {
  return (
    <div className={cn('grid grid-cols-[64px_1fr_repeat(4,96px)] items-center gap-3 px-3 py-3')}>
      <span className="h-4 w-8 rounded bg-surface-elevated" />
      <span className="h-4 w-32 rounded bg-surface-elevated" />
      <span className="h-4 w-10 rounded bg-surface-elevated" />
      <span className="h-4 w-10 rounded bg-surface-elevated" />
      <span className="h-4 w-10 rounded bg-surface-elevated" />
      <span className="h-4 w-10 rounded bg-surface-elevated" />
    </div>
  );
}
