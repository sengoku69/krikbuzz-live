'use client';

import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Lock, ShieldAlert, Target, TrendingUp, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  PREDICTION_BUCKET_DEFINITIONS,
  type PredictionView,
  type WirePredictionBucket,
} from '@krikbuzz/shared';
import { useAuth } from '@/hooks/use-auth';
import { ApiError } from '@/services/api-client';
import { fetchPredictionState, submitPredictionRequest } from '@/services/predictions.service';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  bucketLabel,
  latestScoredPrediction,
  predictionOutcome,
} from '@/features/predictions/prediction-utils';

/** Outcome badge for a scored prediction row. */
export function OutcomeBadge({
  prediction,
  size = 'sm',
}: {
  prediction: PredictionView;
  size?: 'sm' | 'md';
}) {
  const outcome = predictionOutcome(prediction);
  if (outcome === 'exact') {
    return (
      <Badge variant="accent" className={cn(size === 'md' && 'px-3 py-1 text-xs')}>
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Exact · +{prediction.points}
      </Badge>
    );
  }
  if (outcome === 'adjacent') {
    return (
      <Badge variant="info" className={cn(size === 'md' && 'px-3 py-1 text-xs')}>
        <TrendingUp className="h-3 w-3" aria-hidden="true" />
        Adjacent · +{prediction.points}
      </Badge>
    );
  }
  if (outcome === 'pending') {
    return (
      <Badge variant="warning">
        <Clock className="h-3 w-3" aria-hidden="true" />
        Pending
      </Badge>
    );
  }
  if (outcome === 'void') {
    return (
      <Badge variant="default">
        <XCircle className="h-3 w-3" aria-hidden="true" />
        Void
      </Badge>
    );
  }
  return (
    <Badge variant="default">
      <XCircle className="h-3 w-3" aria-hidden="true" />
      Missed · +0
    </Badge>
  );
}

/** Result details for the most recently scored prediction. */
export function ScoredResultStrip({ prediction }: { prediction: PredictionView }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wider text-muted uppercase">
          Last scored · Innings {prediction.innings} · Over {prediction.over}
        </p>
        <OutcomeBadge prediction={prediction} />
      </div>
      <div className="tabular mt-2 grid grid-cols-3 gap-2 font-mono text-xs">
        <div>
          <p className="text-[10px] tracking-wider text-muted uppercase">Your pick</p>
          <p className="mt-0.5 text-sm font-bold text-foreground">
            {bucketLabel(prediction.bucket)}
          </p>
        </div>
        <div>
          <p className="text-[10px] tracking-wider text-muted uppercase">Actual</p>
          <p className="mt-0.5 text-sm font-bold text-foreground">
            {prediction.actualRuns ?? '—'} runs{' '}
            <span className="text-muted">({bucketLabel(prediction.actualBucket)})</span>
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] tracking-wider text-muted uppercase">Points</p>
          <p className="mt-0.5 text-sm font-bold text-accent">+{prediction.points}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Functional over-prediction panel used on the Live Match Centre and the
 * dedicated Predictions page. The backend is authoritative for the target
 * over, locking and scoring; the panel only reflects server state.
 */
export function PredictionPanel({ matchId }: { matchId: string }) {
  const { user, isLoading: authLoading } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = React.useState<WirePredictionBucket | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const isFan = user?.role === 'FAN';

  const stateQuery = useQuery({
    queryKey: ['prediction-state', matchId],
    queryFn: ({ signal }) => fetchPredictionState(matchId, signal),
    enabled: isFan,
    staleTime: 0,
    retry: false,
  });

  const mutation = useMutation({
    mutationFn: (input: { innings: number; over: number; bucket: WirePredictionBucket }) =>
      submitPredictionRequest(matchId, input),
    onSuccess: (prediction) => {
      setFormError(null);
      setSelected(null);
      toast.success(
        `Prediction saved: over ${prediction.over} — ${bucketLabel(prediction.bucket)}`,
      );
      void queryClient.invalidateQueries({ queryKey: ['prediction-state', matchId] });
    },
    onError: (err) => {
      const message =
        err instanceof ApiError ? err.message : 'Could not save your prediction. Please try again.';
      setFormError(message);
      toast.error(message);
      // The window may have moved (over started) or a prediction may already exist.
      void queryClient.invalidateQueries({ queryKey: ['prediction-state', matchId] });
    },
  });

  const state = stateQuery.data;
  const target = state?.target ?? null;
  const targetPrediction =
    state && target
      ? state.predictions.find(
          (p) =>
            p.inningsId === target.inningsId &&
            p.over === target.nextOver &&
            p.status === 'PENDING',
        )
      : undefined;
  const latestScored = state ? latestScoredPrediction(state.predictions) : null;
  const lockedIn = Boolean(targetPrediction);
  const effectiveSelection: WirePredictionBucket | null = targetPrediction?.bucket ?? selected;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!target || !selected || lockedIn || mutation.isPending) return;
    setFormError(null);
    mutation.mutate({ innings: target.inningsNumber, over: target.nextOver, bucket: selected });
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Target className="h-4 w-4 text-accent" aria-hidden="true" />
          Over prediction
        </CardTitle>
        {state?.window.open && target ? (
          <Badge variant="accent">Over {target.nextOver}</Badge>
        ) : (
          <Badge variant="default">Predictions</Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {authLoading ? (
          <div className="space-y-2" aria-hidden="true">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : !user ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted">
              Log in to predict the runs scored in the next over and earn leaderboard points.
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
          <div className="flex items-start gap-3 rounded-[10px] border border-border bg-surface-secondary/60 p-3">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <p className="text-sm leading-relaxed text-muted">
              Admin accounts don&apos;t take part in fan predictions. Log in with a fan account to
              play.
            </p>
          </div>
        ) : stateQuery.isLoading ? (
          <div className="space-y-2" aria-hidden="true">
            <Skeleton className="h-4 w-1/2" />
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
            <Skeleton className="h-10 w-full" />
          </div>
        ) : stateQuery.isError || !state ? (
          <div role="alert" className="space-y-2 text-sm text-muted">
            <p>Couldn&apos;t load prediction state.</p>
            <Button size="sm" variant="secondary" onClick={() => void stateQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : !state.window.open || !target ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-muted">
              {state.window.reason ?? 'Predictions are closed for now.'}
            </p>
            {latestScored && <ScoredResultStrip prediction={latestScored} />}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <p className="text-[11px] font-semibold tracking-[0.16em] text-accent uppercase">
                Predict the next over
              </p>
              <p className="tabular mt-1 font-mono text-2xl font-extrabold text-foreground">
                Over {target.nextOver}
              </p>
              <p className="text-xs text-muted">
                Innings {target.inningsNumber} · Cycle {target.cycleNumber} ·{' '}
                {target.currentOver > 0
                  ? `Over ${target.currentOver} in progress`
                  : 'First over about to start'}
              </p>
            </div>

            <div
              className="grid grid-cols-3 gap-2"
              role="group"
              aria-label="Expected runs in the next over"
            >
              {PREDICTION_BUCKET_DEFINITIONS.map((bucket) => {
                const active = effectiveSelection === bucket.value;
                const disabled = lockedIn || mutation.isPending;
                return (
                  <button
                    key={bucket.value}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => {
                      setSelected(bucket.value);
                      setFormError(null);
                    }}
                    className={cn(
                      'flex flex-col items-center gap-1 rounded-[10px] border px-2 py-3 text-center transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      active
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-border bg-surface-secondary/60 text-foreground hover:border-accent/50',
                      disabled && !active && 'cursor-not-allowed opacity-50',
                      disabled && active && 'cursor-default',
                    )}
                  >
                    <span className="tabular font-mono text-xl font-extrabold">{bucket.label}</span>
                    <span className="text-[10px] leading-tight text-muted">
                      {bucket.description}
                    </span>
                  </button>
                );
              })}
            </div>

            {lockedIn && targetPrediction ? (
              <div
                className="flex items-start gap-2 rounded-[10px] border border-accent/40 bg-accent/10 px-3 py-2.5 text-xs text-accent"
                data-testid="prediction-saved"
              >
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    Prediction saved: {bucketLabel(targetPrediction.bucket)} for over{' '}
                    {targetPrediction.over}
                  </p>
                  <p className="mt-0.5 text-accent/80">
                    It locks when over {target.nextOver} begins and can&apos;t be changed.
                  </p>
                </div>
              </div>
            ) : null}

            {formError && (
              <p role="alert" className="text-xs font-medium text-live">
                {formError}
              </p>
            )}

            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={!selected || lockedIn || mutation.isPending}
            >
              {lockedIn ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Prediction saved
                </>
              ) : mutation.isPending ? (
                'Submitting…'
              ) : (
                <>
                  <Target className="h-3.5 w-3.5" aria-hidden="true" />
                  {selected ? `Submit ${bucketLabel(selected)}` : 'Select a bucket to submit'}
                </>
              )}
            </Button>

            <p className="text-[11px] leading-relaxed text-muted">
              One prediction per over. Exact bucket earns 10 points, adjacent bucket 3. Predictions
              lock the moment the over&apos;s first ball is bowled.
            </p>

            {latestScored && <ScoredResultStrip prediction={latestScored} />}

            <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted">
              <span>
                Your points:{' '}
                <span className="tabular font-mono font-semibold text-foreground">
                  {state.stats.totalPoints}
                </span>
              </span>
              <span>
                Accuracy:{' '}
                <span className="tabular font-mono font-semibold text-foreground">
                  {state.stats.accuracy}%
                </span>
              </span>
              <Link href="/predictions" className="font-medium text-accent hover:underline">
                History
              </Link>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
