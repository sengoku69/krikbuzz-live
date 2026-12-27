'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarClock, Radio, Sparkles, Trophy } from 'lucide-react';
import type { MatchSummary } from '@krikbuzz/shared';
import { useLiveMatches } from '@/hooks/use-live-match';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { ScoreLine, StatusBadge, TeamBadge } from '@/features/matches/match-bits';
import { PwaInstallPrompt } from '@/components/pwa/pwa-install-prompt';
import { formatDateTime } from '@/lib/utils';

/** Demo / synthetic matches are clearly labelled so they are never mistaken for real fixtures. */
function isSyntheticMatch(match: Pick<MatchSummary, 'id' | 'title'>): boolean {
  return match.id.startsWith('demo') || /demo/i.test(match.title);
}

function inningsFor(match: MatchSummary, inningsNumber: number) {
  return match.innings.find((inn) => inn.inningsNumber === inningsNumber);
}

function FeaturedMatchCard({ match }: { match: MatchSummary }) {
  const live = match.status === 'LIVE';
  return (
    <Card className="relative overflow-hidden border-accent/25">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(600px 260px at 90% 0%, rgb(185 243 107 / 0.12), transparent 60%), radial-gradient(500px 260px at 0% 100%, rgb(84 184 232 / 0.1), transparent 60%)',
        }}
        aria-hidden="true"
      />
      <CardHeader className="relative flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
          <CardTitle>Featured match</CardTitle>
        </div>
        <StatusBadge status={match.status} />
      </CardHeader>
      <CardContent className="relative space-y-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {match.title}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {match.venue && <p className="text-sm text-muted">{match.venue}</p>}
            {isSyntheticMatch(match) && <Badge variant="info">Demo · simulated feed</Badge>}
          </div>
        </div>

        <div className="space-y-3 rounded-[14px] border border-border bg-surface-secondary/60 p-4">
          <ScoreLine
            team={match.homeTeam}
            runs={inningsFor(match, 1)?.totalRuns ?? 0}
            wickets={inningsFor(match, 1)?.wickets ?? 0}
            legalBalls={inningsFor(match, 1)?.legalBalls ?? 0}
            live={live && match.currentInnings === 1}
          />
          <div className="h-px bg-border" />
          <ScoreLine
            team={match.awayTeam}
            runs={inningsFor(match, 2)?.totalRuns ?? 0}
            wickets={inningsFor(match, 2)?.wickets ?? 0}
            legalBalls={inningsFor(match, 2)?.legalBalls ?? 0}
            live={live && match.currentInnings === 2}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button asChild>
            <Link href={`/matches/${match.id}`}>
              {live ? 'Open live match centre' : 'View match centre'}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            {match.status === 'UPCOMING'
              ? 'Starts soon'
              : `Updated ${formatDateTime(match.updatedAt)}`}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function MatchCard({ match }: { match: MatchSummary }) {
  return (
    <Link
      href={`/matches/${match.id}`}
      className="group block rounded-[14px] border border-border bg-surface p-5 shadow-[var(--shadow-card)] transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <StatusBadge status={match.status} />
          {isSyntheticMatch(match) && <Badge variant="info">Demo</Badge>}
        </span>
        <span className="text-xs text-muted">{match.venue ?? 'Venue TBD'}</span>
      </div>
      <p className="mb-4 line-clamp-1 text-sm font-semibold text-foreground group-hover:text-accent">
        {match.title}
      </p>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TeamBadge team={match.homeTeam} size="sm" />
            <span className="text-sm text-foreground">{match.homeTeam.name}</span>
          </div>
          <span className="tabular font-mono text-sm font-semibold text-muted">
            {inningsFor(match, 1)
              ? `${inningsFor(match, 1)!.totalRuns}/${inningsFor(match, 1)!.wickets}`
              : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TeamBadge team={match.awayTeam} size="sm" />
            <span className="text-sm text-foreground">{match.awayTeam.name}</span>
          </div>
          <span className="tabular font-mono text-sm font-semibold text-muted">
            {inningsFor(match, 2)
              ? `${inningsFor(match, 2)!.totalRuns}/${inningsFor(match, 2)!.wickets}`
              : '—'}
          </span>
        </div>
      </div>
    </Link>
  );
}

export function HomeView() {
  const { data, isLoading, isError, refetch } = useLiveMatches();

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        description="We couldn't load the matches right now."
        onRetry={() => void refetch()}
      />
    );
  }

  const liveMatches = data.filter((m) => m.status === 'LIVE');
  const upcoming = data.filter((m) => m.status === 'UPCOMING');
  const completed = data.filter((m) => m.status === 'COMPLETED');
  const featured = liveMatches[0] ?? upcoming[0] ?? completed[0] ?? null;

  return (
    <div className="space-y-8">
      {/* Welcome */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">
            Krikbuzz Live
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Your match centre, live.
          </h1>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            Follow every ball, predict the over, climb the leaderboard and talk cricket with fans
            across India.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <Radio className="h-4 w-4 text-live" aria-hidden="true" />
          <span>{liveMatches.length} live now</span>
        </div>
      </section>

      {/* PWA install prompt — only when the browser offers installation */}
      <PwaInstallPrompt />

      {/* Featured match */}
      {featured && <FeaturedMatchCard match={featured} />}

      {/* Live section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
            <span className="animate-live-dot h-2 w-2 rounded-full bg-live" aria-hidden="true" />
            Live matches
          </h2>
          <span className="text-xs text-muted">{liveMatches.length} live</span>
        </div>
        {liveMatches.length === 0 ? (
          <EmptyState
            icon={Radio}
            title="No live match right now"
            description="The always-running demo match starts automatically when the API server boots. If it is paused by an administrator, it will resume shortly."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {liveMatches.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </div>
        )}
      </section>

      {/* Upcoming */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Upcoming matches</h2>
        {upcoming.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="No upcoming matches"
            description="New fixtures will appear here once they are scheduled by the match administrators."
          />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {upcoming.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </div>
        )}
      </section>

      {/* Completed */}
      {completed.length > 0 && (
        <section className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-foreground">
            <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
            Recently completed
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {completed.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
