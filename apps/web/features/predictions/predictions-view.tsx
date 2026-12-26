'use client';

import * as React from 'react';
import { CheckCircle2, Info, Lock, Target, Trophy } from 'lucide-react';
import {
  PREDICTION_BUCKET_DEFINITIONS,
  PREDICTION_POINTS_ADJACENT,
  PREDICTION_POINTS_EXACT,
} from '@krikbuzz/shared';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

export function PredictionsView() {
  const { user } = useAuth();
  const [selected, setSelected] = React.useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Predictions</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Call the over
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">
          Pick how many runs will be scored in the next over. Predictions lock the moment the over
          begins, and points are awarded once the over is complete.
        </p>
      </div>

      {/* Status strip */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-elevated text-muted">
              <Lock className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Prediction status</p>
              <p className="text-xs text-muted">Awaiting live match data (Phase 4)</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-elevated text-muted">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Your prediction</p>
              <p className="text-xs text-muted">
                {user ? 'No over open for predictions yet' : 'Log in to predict'}
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-3 p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-border bg-surface-elevated text-muted">
              <Trophy className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Points</p>
              <p className="text-xs text-muted">Scoring updates after each over</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Buckets */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>Choose a run bucket</CardTitle>
              <CardDescription>Three buckets cover every possible over total.</CardDescription>
            </div>
            <Badge variant="info">Phase 4</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {PREDICTION_BUCKET_DEFINITIONS.map((bucket) => {
              const active = selected === bucket.bucket;
              return (
                <button
                  key={bucket.bucket}
                  type="button"
                  disabled
                  aria-pressed={active}
                  onClick={() => setSelected(bucket.bucket)}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-[14px] border p-5 text-left transition-all',
                    active ? 'border-accent bg-accent/10' : 'border-border bg-surface-secondary/60',
                    'cursor-not-allowed opacity-80',
                  )}
                >
                  <span className="tabular font-mono text-3xl font-extrabold text-foreground">
                    {bucket.label}
                  </span>
                  <span className="text-xs text-muted">{bucket.description}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled>
              <Target className="h-4 w-4" aria-hidden="true" />
              Submit prediction
            </Button>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              Submissions open once live scoring begins in Phase 4.
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Scoring explanation */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">How scoring works</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm text-muted">
            <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3">
              <span>Exact bucket</span>
              <span className="tabular font-mono font-bold text-accent">
                +{PREDICTION_POINTS_EXACT} pts
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3">
              <span>Adjacent bucket</span>
              <span className="tabular font-mono font-bold text-info">
                +{PREDICTION_POINTS_ADJACENT} pts
              </span>
            </div>
            <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3">
              <span>Non-adjacent bucket</span>
              <span className="tabular font-mono font-bold text-muted">0 pts</span>
            </div>
            <p className="text-xs leading-relaxed text-muted/80">
              One prediction per fan per over. Predictions are locked when the over starts and
              scored after the final ball of the over.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Leaderboard preview</CardTitle>
          </CardHeader>
          <CardContent>
            <EmptyState
              className="border-0 bg-transparent py-6"
              icon={Trophy}
              title="No predictions scored yet"
              description="The top predictors for the current match will appear here after the first over is scored in Phase 4."
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
