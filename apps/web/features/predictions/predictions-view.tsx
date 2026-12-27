'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ListChecks,
  Lock,
  ShieldAlert,
  Target,
  TrendingUp,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  PREDICTION_BUCKET_DEFINITIONS,
  PREDICTION_POINTS_ADJACENT,
  PREDICTION_POINTS_EXACT,
} from '@krikbuzz/shared';
import { useAuth } from '@/hooks/use-auth';
import { useLiveMatches } from '@/hooks/use-live-match';
import { useLiveMatchSocket } from '@/hooks/use-live-match-socket';
import { fetchPredictionState } from '@/services/predictions.service';
import { PredictionPanel, OutcomeBadge } from '@/features/predictions/prediction-panel';
import { bucketLabel } from '@/features/predictions/prediction-utils';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { ScoreLine, StatusBadge } from '@/features/matches/match-bits';

function StatsGrid({
  stats,
}: {
  stats: {
    totalPredictions: number;
    scoredPredictions: number;
    pendingPredictions: number;
    exactPredictions: number;
    adjacentPredictions: number;
    incorrectPredictions: number;
    totalPoints: number;
    accuracy: number;
  };
}) {
  const items = [
    { label: 'Total predictions', value: String(stats.totalPredictions) },
    { label: 'Scored', value: String(stats.scoredPredictions) },
    { label: 'Exact', value: String(stats.exactPredictions), tone: 'text-accent' },
    { label: 'Adjacent', value: String(stats.adjacentPredictions), tone: 'text-info' },
    { label: 'Incorrect', value: String(stats.incorrectPredictions) },
    { label: 'Total points', value: String(stats.totalPoints), tone: 'text-accent' },
    { label: 'Accuracy', value: `${stats.accuracy}%` },
    { label: 'Pending', value: String(stats.pendingPredictions) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2.5"
        >
          <p className="text-[10px] tracking-wider text-muted uppercase">{item.label}</p>
          <p
            className={`tabular mt-1 font-mono text-lg font-bold ${item.tone ?? 'text-foreground'}`}
          >
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}

export function PredictionsView() {
  const { user, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const matchesQuery = useLiveMatches();
  const matches = matchesQuery.data ?? [];
  const match = matches.find((m) => m.status === 'LIVE') ?? matches[0] ?? null;
  const matchId = match?.id ?? null;

  // Live invalidation through the shared WebSocket connection (same client as
  // the Match Centre — no extra connection per page).
  const socket = useLiveMatchSocket(matchId ?? '', Boolean(matchId));
  const lastRefetchedSeq = React.useRef(0);
  React.useEffect(() => {
    if (!matchId) return;
    if (socket.lastSequence > lastRefetchedSeq.current) {
      lastRefetchedSeq.current = socket.lastSequence;
      void queryClient.invalidateQueries({ queryKey: ['prediction-state', matchId] });
    }
  }, [socket.lastSequence, queryClient, matchId]);

  const isFan = user?.role === 'FAN';
  const stateQuery = useQuery({
    queryKey: ['prediction-state', matchId],
    queryFn: ({ signal }) => fetchPredictionState(matchId!, signal),
    enabled: isFan && Boolean(matchId),
    staleTime: 0,
    retry: false,
  });

  if (matchesQuery.isLoading || authLoading) return <PageSkeleton />;
  if (matchesQuery.isError) {
    return (
      <ErrorState
        description="We couldn't load the current match."
        onRetry={() => void matchesQuery.refetch()}
      />
    );
  }
  if (!match || !matchId) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Call the over
        </h1>
        <EmptyState
          icon={Target}
          title="No match available for predictions"
          description="Predictions open as soon as a match starts. Check back shortly."
          action={
            <Button asChild variant="secondary">
              <Link href="/">Back to matches</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const state = stateQuery.data;
  const predictions = state?.predictions ?? [];

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Predictions</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Call the over
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Pick how many runs will be scored in the next over. One prediction per over — it locks the
          moment that over&apos;s first ball is bowled and is scored as soon as the over completes.
        </p>
      </div>

      {/* Current match strip */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={match.status} />
              <Badge variant="default">Cycle {match.cycleNumber}</Badge>
              {match.currentInnings > 0 && (
                <Badge variant="info">Innings {match.currentInnings}</Badge>
              )}
            </div>
            <h2 className="truncate text-base font-semibold text-foreground">{match.title}</h2>
          </div>
          <div className="grid min-w-0 flex-1 gap-2 sm:max-w-sm">
            <ScoreLine
              team={match.homeTeam}
              runs={match.innings.find((i) => i.inningsNumber === 1)?.totalRuns ?? 0}
              wickets={match.innings.find((i) => i.inningsNumber === 1)?.wickets ?? 0}
              legalBalls={match.innings.find((i) => i.inningsNumber === 1)?.legalBalls ?? 0}
              live={match.status === 'LIVE' && match.currentInnings === 1}
            />
            <ScoreLine
              team={match.awayTeam}
              runs={match.innings.find((i) => i.inningsNumber === 2)?.totalRuns ?? 0}
              wickets={match.innings.find((i) => i.inningsNumber === 2)?.wickets ?? 0}
              legalBalls={match.innings.find((i) => i.inningsNumber === 2)?.legalBalls ?? 0}
              live={match.status === 'LIVE' && match.currentInnings === 2}
            />
          </div>
          <Button asChild size="sm" variant="secondary" className="shrink-0">
            <Link href={`/matches/${matchId}`}>Open match centre</Link>
          </Button>
        </CardContent>
      </Card>

      {!user ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <PredictionPanel matchId={matchId} />
          <ScoringRulesCard />
        </div>
      ) : !isFan ? (
        <Card>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Administrators don&apos;t participate in fan predictions
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  Prediction submission is restricted to fan accounts. You can still view the live
                  match and manage the simulator from the admin dashboard.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <PredictionPanel matchId={matchId} />

            <Card>
              <CardHeader className="flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ListChecks className="h-4 w-4 text-accent" aria-hidden="true" />
                    Your predictions
                  </CardTitle>
                  <CardDescription>
                    Every prediction for this match, across all innings and cycles.
                  </CardDescription>
                </div>
                {state && (
                  <Badge variant="accent">
                    {state.stats.totalPoints} pts · {state.stats.accuracy}%
                  </Badge>
                )}
              </CardHeader>
              <CardContent>
                {stateQuery.isLoading ? (
                  <p className="text-sm text-muted">Loading your predictions…</p>
                ) : stateQuery.isError ? (
                  <ErrorState
                    description="We couldn't load your predictions."
                    onRetry={() => void stateQuery.refetch()}
                  />
                ) : predictions.length === 0 ? (
                  <EmptyState
                    className="border-0 bg-transparent py-8"
                    icon={Target}
                    title="No predictions yet"
                    description="Pick a bucket above to make your first prediction for the next over."
                  />
                ) : (
                  <ul className="max-h-[420px] scrollbar-thin space-y-1.5 overflow-y-auto pr-1">
                    {predictions.map((p) => (
                      <li
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-secondary/50 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="tabular font-mono text-sm text-foreground">
                            Innings {p.innings} · Over {p.over}
                            {p.cycleNumber ? (
                              <span className="ml-1 font-sans text-xs text-muted">
                                · Cycle {p.cycleNumber}
                              </span>
                            ) : null}
                          </p>
                          <p className="mt-0.5 text-xs text-muted">
                            Predicted{' '}
                            <span className="font-medium text-foreground">
                              {bucketLabel(p.bucket)}
                            </span>
                            {p.status === 'SCORED' && p.actualRuns !== null ? (
                              <>
                                {' '}
                                · Actual {p.actualRuns} {p.actualRuns === 1 ? 'run' : 'runs'} (
                                {bucketLabel(p.actualBucket)})
                              </>
                            ) : p.status === 'VOID' ? (
                              ' · Over not bowled (innings ended)'
                            ) : (
                              ' · Locked in'
                            )}
                          </p>
                        </div>
                        <OutcomeBadge prediction={p} />
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Trophy className="h-4 w-4 text-warning" aria-hidden="true" />
                  Your statistics
                </CardTitle>
                <CardDescription>
                  Accuracy = exact predictions ÷ scored predictions.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {state ? (
                  <StatsGrid stats={state.stats} />
                ) : (
                  <p className="text-sm text-muted">Loading statistics…</p>
                )}
              </CardContent>
            </Card>
            <ScoringRulesCard />
          </div>
        </div>
      )}
    </div>
  );
}

function ScoringRulesCard() {
  const rules = [
    {
      icon: CheckCircle2,
      title: `Exact bucket — ${PREDICTION_POINTS_EXACT} points`,
      description: 'Your bucket matches the runs scored in the over.',
      tone: 'text-accent',
    },
    {
      icon: TrendingUp,
      title: `Adjacent bucket — ${PREDICTION_POINTS_ADJACENT} points`,
      description: 'One bucket away: 0–5 ↔ 6–10 ↔ 11+.',
      tone: 'text-info',
    },
    {
      icon: XCircle,
      title: 'Non-adjacent — 0 points',
      description: '0–5 and 11+ are not adjacent to each other.',
      tone: 'text-muted',
    },
    {
      icon: Lock,
      title: 'Locked at the first ball',
      description:
        'Predictions for an over close the instant its first delivery (including a wide or no-ball) is recorded.',
      tone: 'text-warning',
    },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">How scoring works</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rules.map((rule) => (
          <div key={rule.title} className="flex items-start gap-2.5">
            <rule.icon className={`mt-0.5 h-4 w-4 shrink-0 ${rule.tone}`} aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-foreground">{rule.title}</p>
              <p className="text-xs leading-relaxed text-muted">{rule.description}</p>
            </div>
          </div>
        ))}
        <div className="grid grid-cols-3 gap-2 border-t border-border pt-3">
          {PREDICTION_BUCKET_DEFINITIONS.map((bucket) => (
            <div
              key={bucket.value}
              className="rounded-[10px] border border-border bg-surface-secondary/60 px-2 py-2 text-center"
            >
              <p className="tabular font-mono text-base font-bold text-foreground">
                {bucket.label}
              </p>
              <p className="text-[10px] text-muted">{bucket.description}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
