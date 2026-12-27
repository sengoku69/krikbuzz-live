'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Trophy } from 'lucide-react';
import { fetchLeaderboard } from '@/services/predictions.service';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/** Compact top-3 leaderboard preview shown in the Match Centre sidebar. */
export function LeaderboardPreview({ matchId }: { matchId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: ({ signal }) => fetchLeaderboard(matchId, signal),
    staleTime: 0,
    retry: false,
  });

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
          Leaderboard preview
        </CardTitle>
        <Link href="/leaderboard" className="text-xs font-medium text-accent hover:underline">
          View all
        </Link>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2" aria-hidden="true">
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
            <Skeleton className="h-7 w-full" />
          </div>
        ) : isError ? (
          <p className="text-xs text-muted">Leaderboard unavailable right now.</p>
        ) : !data || data.leaderboard.length === 0 ? (
          <p className="text-xs leading-relaxed text-muted">
            No scored predictions yet. Be the first to call an over correctly and top the table.
          </p>
        ) : (
          <ol className="space-y-1.5">
            {data.leaderboard.slice(0, 3).map((entry) => (
              <li
                key={entry.userId}
                className="flex items-center gap-2.5 rounded-[10px] border border-border bg-surface-secondary/50 px-3 py-2"
              >
                <span
                  className={`tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-bold ${
                    entry.rank === 1
                      ? 'border-accent/50 bg-accent/15 text-accent'
                      : entry.rank === 2
                        ? 'border-info/50 bg-info/15 text-info'
                        : 'border-warning/50 bg-warning/15 text-warning'
                  }`}
                >
                  {entry.rank}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                  {entry.name}
                </span>
                <span className="tabular font-mono text-sm font-bold text-accent">
                  {entry.points}
                </span>
              </li>
            ))}
          </ol>
        )}
        <CardDescription className="mt-3 text-[11px]">
          Points from every scored over across all match cycles.
        </CardDescription>
      </CardContent>
    </Card>
  );
}
