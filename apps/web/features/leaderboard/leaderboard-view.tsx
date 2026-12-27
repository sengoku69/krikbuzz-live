'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Crown, RefreshCw, Trophy } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { usePageVisible } from '@/hooks/use-live-match';
import { fetchLeaderboard } from '@/services/predictions.service';
import type { LeaderboardEntry } from '@krikbuzz/shared';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { cn } from '@/lib/utils';

const MATCH_ID = 'demo';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'F';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={cn(
        'tabular flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold',
        rank === 1 && 'border-accent/50 bg-accent/15 text-accent',
        rank === 2 && 'border-info/50 bg-info/15 text-info',
        rank === 3 && 'border-warning/50 bg-warning/15 text-warning',
        rank > 3 && 'border-border bg-surface-elevated text-muted',
      )}
    >
      {rank}
    </span>
  );
}

function LeaderboardRow({
  entry,
  isCurrentUser,
}: {
  entry: LeaderboardEntry;
  isCurrentUser: boolean;
}) {
  return (
    <li
      className={cn(
        'rounded-[10px] border px-3 py-2.5 transition-colors',
        isCurrentUser ? 'border-accent/50 bg-accent/5' : 'border-border bg-surface-secondary/50',
      )}
      data-testid="leaderboard-row"
    >
      <div className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[36px_minmax(0,1fr)_72px_64px_76px_56px]">
        <RankBadge rank={entry.rank} />
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[10px] font-bold text-muted"
            aria-hidden="true"
          >
            {initials(entry.name)}
          </span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-foreground">
              {entry.rank === 1 && (
                <Crown className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              )}
              <span className="truncate">{entry.name}</span>
              {isCurrentUser && (
                <Badge variant="accent" className="shrink-0">
                  You
                </Badge>
              )}
            </p>
            <p className="text-[11px] text-muted sm:hidden">
              {entry.exactPredictions} exact · {entry.adjacentPredictions} adjacent ·{' '}
              {entry.totalPredictions} scored
            </p>
          </div>
        </div>
        <p className="tabular text-right font-mono text-base font-bold text-accent">
          {entry.points}
          <span className="ml-1 font-sans text-[10px] font-medium text-muted sm:hidden">pts</span>
        </p>
        <p className="tabular hidden text-right font-mono text-sm text-foreground sm:block">
          {entry.exactPredictions}
        </p>
        <p className="tabular hidden text-right font-mono text-sm text-info sm:block">
          {entry.adjacentPredictions}
        </p>
        <p className="tabular hidden text-right font-mono text-sm text-muted sm:block">
          {entry.totalPredictions}
        </p>
      </div>
    </li>
  );
}

export function LeaderboardView() {
  const { user } = useAuth();
  const visible = usePageVisible();
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['leaderboard', MATCH_ID],
    queryFn: ({ signal }) => fetchLeaderboard(MATCH_ID, signal),
    refetchInterval: visible ? 5000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
    retry: false,
  });

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        description="We couldn't load the leaderboard right now."
        onRetry={() => void refetch()}
      />
    );
  }

  const entries = data.leaderboard;
  const myEntry = user ? (entries.find((e) => e.userId === user.id) ?? null) : null;

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">
            Leaderboard
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Top predictors
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted">
            Rankings aggregate every scored prediction across all innings and cycles of the demo
            match. Exact bucket = 10 points, adjacent bucket = 3 points.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          aria-label="Refresh leaderboard"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </div>

      {/* Current user's standing */}
      {user && myEntry && (
        <Card className="border-accent/25">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-center gap-3">
              <RankBadge rank={myEntry.rank} />
              <div>
                <p className="text-sm font-semibold text-foreground">Your position</p>
                <p className="text-xs text-muted">
                  Rank {myEntry.rank} of {entries.length} · {myEntry.totalPredictions} scored
                  predictions
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-center">
              {[
                { label: 'Points', value: String(myEntry.points), tone: 'text-accent' },
                {
                  label: 'Exact',
                  value: String(myEntry.exactPredictions),
                  tone: 'text-foreground',
                },
                {
                  label: 'Adjacent',
                  value: String(myEntry.adjacentPredictions),
                  tone: 'text-info',
                },
              ].map((stat) => (
                <div key={stat.label} className="min-w-[56px]">
                  <p className={cn('tabular font-mono text-xl font-bold', stat.tone)}>
                    {stat.value}
                  </p>
                  <p className="text-[10px] tracking-wider text-muted uppercase">{stat.label}</p>
                </div>
              ))}
              <Button asChild size="sm" variant="secondary">
                <Link href="/predictions">Make a prediction</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {user && !myEntry && entries.length > 0 && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <p className="text-muted">
              You don&apos;t have any scored predictions yet. Call an over on the live match to join
              the table.
            </p>
            <Button asChild size="sm" variant="secondary">
              <Link href="/predictions">Go to predictions</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
              Current match ranking
            </CardTitle>
            <CardDescription>
              Ties break by exact hits, then adjacent hits, then who reached the score first.
            </CardDescription>
          </div>
          <Badge variant="default">{entries.length} ranked</Badge>
        </CardHeader>
        <CardContent>
          {entries.length === 0 ? (
            <EmptyState
              className="border-0 bg-transparent py-10"
              icon={Trophy}
              title="Leaderboard is warming up"
              description="Rankings appear as soon as fans' over predictions are scored. Head to the Live Match Centre to make the first call."
              action={
                <Button asChild size="sm">
                  <Link href="/matches/demo">Open live match centre</Link>
                </Button>
              }
            />
          ) : (
            <>
              {/* Desktop column headings */}
              <div className="mb-2 hidden grid-cols-[36px_minmax(0,1fr)_72px_64px_76px_56px] items-center gap-3 px-3 text-[10px] font-semibold tracking-wider text-muted uppercase sm:grid">
                <span>#</span>
                <span>Fan</span>
                <span className="text-right">Points</span>
                <span className="text-right">Exact</span>
                <span className="text-right">Adjacent</span>
                <span className="text-right">Scored</span>
              </div>
              <ol className="space-y-1.5" aria-label="Leaderboard">
                {entries.map((entry) => (
                  <LeaderboardRow
                    key={entry.userId}
                    entry={entry}
                    isCurrentUser={Boolean(user && entry.userId === user.id)}
                  />
                ))}
              </ol>
              <p className="mt-4 text-[11px] text-muted">
                Updated {new Date(data.generatedAt).toLocaleTimeString()} · Only public fan display
                names and prediction statistics are shown.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
