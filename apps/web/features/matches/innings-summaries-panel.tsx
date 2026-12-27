'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bot, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import type { InningsSummaryView, MatchSummary } from '@krikbuzz/shared';
import { fetchInningsSummaries } from '@/services/profile.service';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatOvers } from '@/lib/utils';

function SummaryBlock({
  summary,
  innings,
}: {
  summary: InningsSummaryView;
  innings: MatchSummary['innings'][number] | undefined;
}) {
  return (
    <div
      className="rounded-[12px] border border-border bg-surface-secondary/50 p-4"
      data-testid="innings-summary"
      data-status={summary.status}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">
          Innings {summary.inningsNumber}
          {innings ? ` — ${innings.battingTeam.name}` : ''}
        </p>
        <Badge variant="accent">
          <Bot className="h-3 w-3" aria-hidden="true" />
          AI-generated
        </Badge>
      </div>

      {/* Verified numerical statistics, always shown separately from AI text. */}
      {innings && (
        <div
          className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
          data-testid="innings-summary-stats"
        >
          {[
            { label: 'Score', value: `${innings.totalRuns}/${innings.wickets}` },
            { label: 'Overs', value: formatOvers(innings.legalBalls) },
            {
              label: 'Run rate',
              value:
                innings.legalBalls > 0
                  ? ((innings.totalRuns * 6) / innings.legalBalls).toFixed(2)
                  : '0.00',
            },
            { label: 'Status', value: innings.status === 'COMPLETED' ? 'Completed' : 'Live' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-[8px] border border-border/70 bg-surface px-2 py-1.5"
            >
              <p className="text-[10px] tracking-wider text-muted uppercase">{stat.label}</p>
              <p className="tabular font-mono text-sm font-bold text-foreground">{stat.value}</p>
            </div>
          ))}
        </div>
      )}

      {summary.status === 'COMPLETED' && summary.summary ? (
        <p className="text-sm leading-relaxed text-foreground" data-testid="innings-summary-text">
          {summary.summary}
        </p>
      ) : summary.status === 'FAILED' ? (
        <p
          className="flex items-start gap-2 text-sm text-muted"
          data-testid="innings-summary-unavailable"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          AI summary unavailable for this innings. The verified scorecard above is unaffected.
        </p>
      ) : (
        <p
          className="flex items-center gap-2 text-sm text-muted"
          data-testid="innings-summary-pending"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Generating the AI innings summary…
        </p>
      )}
      {summary.status === 'COMPLETED' && summary.provider && (
        <p className="mt-2 text-[11px] text-muted">
          AI-generated from verified match data · provider: {summary.provider}
          {summary.model ? ` (${summary.model})` : ''}
        </p>
      )}
    </div>
  );
}

/**
 * AI innings summaries for the match's current cycle. Shown once an innings
 * has completed; the narrative is clearly labelled as AI-generated and the
 * verified numerical statistics are displayed separately. Updates live over
 * the shared WebSocket (`socketSummaries`) and via a low-frequency refetch
 * while a completed innings has no summary yet.
 */
function mergeSummaries(
  rest: InningsSummaryView[] | undefined,
  socketSummaries: Record<string, InningsSummaryView>,
  cycleNumber: number,
): InningsSummaryView[] {
  const map = new Map<string, InningsSummaryView>();
  for (const s of rest ?? []) map.set(s.inningsId, s);
  for (const [inningsId, s] of Object.entries(socketSummaries)) {
    if (s.cycleNumber !== cycleNumber) continue;
    const existing = map.get(inningsId);
    if (!existing || s.status === 'COMPLETED' || existing.status !== 'COMPLETED') {
      map.set(inningsId, s);
    }
  }
  return [...map.values()].sort((a, b) => a.inningsNumber - b.inningsNumber);
}

export function InningsSummariesPanel({
  match,
  socketSummaries,
}: {
  match: MatchSummary;
  socketSummaries: Record<string, InningsSummaryView>;
}) {
  const hasCompletedInnings = match.innings.some((i) => i.status === 'COMPLETED');
  const previousCycle = match.cycleNumber > 1 ? match.cycleNumber - 1 : null;

  const query = useQuery({
    queryKey: ['summaries', match.id, match.cycleNumber],
    queryFn: ({ signal }) => fetchInningsSummaries(match.id, { signal }),
    staleTime: 0,
    retry: false,
    refetchInterval: (q) => {
      const data = q.state.data;
      if (!data) return false;
      const incomplete = data.summaries.some(
        (s) => s.status === 'PENDING' || s.status === 'PROCESSING',
      );
      // Keep polling briefly while a summary is generating; stop once settled.
      return incomplete ? 4000 : false;
    },
  });

  const previousQuery = useQuery({
    queryKey: ['summaries', match.id, previousCycle],
    enabled: previousCycle !== null,
    queryFn: ({ signal }) => fetchInningsSummaries(match.id, { cycle: previousCycle!, signal }),
    staleTime: 0,
    retry: false,
  });

  const summaries = React.useMemo(
    () => mergeSummaries(query.data?.summaries, socketSummaries, match.cycleNumber),
    [query.data, socketSummaries, match.cycleNumber],
  );
  const previousSummaries = React.useMemo(
    () =>
      previousCycle
        ? mergeSummaries(previousQuery.data?.summaries, socketSummaries, previousCycle)
        : [],
    [previousQuery.data, socketSummaries, previousCycle],
  );

  const hasPreviousResult = previousCycle !== null && previousSummaries.length > 0;
  if (!hasCompletedInnings && summaries.length === 0 && !hasPreviousResult) return null;

  const aiConfigured = query.data?.aiConfigured ?? true;

  return (
    <Card data-testid="innings-summaries-panel">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              Innings summaries
              <Badge variant="accent">AI</Badge>
            </CardTitle>
            <CardDescription>
              AI narrative written only from the verified ball-by-ball record. Scores and overs
              above are computed directly from the database.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {summaries.length === 0 ? (
          <p className="text-sm text-muted" data-testid="innings-summary-empty">
            {aiConfigured
              ? 'The AI summary is generated asynchronously once an innings completes.'
              : 'AI summaries are unavailable because no AI provider is configured on this server.'}
          </p>
        ) : (
          summaries.map((summary) => (
            <SummaryBlock
              key={summary.id}
              summary={summary}
              innings={match.innings.find((i) => i.id === summary.inningsId)}
            />
          ))
        )}
        {hasPreviousResult && (
          <div
            className="space-y-2 border-t border-border pt-3"
            data-testid="previous-cycle-summaries"
          >
            <p className="text-xs font-semibold tracking-wider text-muted uppercase">
              Previous cycle {previousCycle}
              {match.result ? ` · ${resultLabel(match.result)}` : ''}
            </p>
            {previousSummaries.map((summary) => (
              <SummaryBlock key={`prev-${summary.id}`} summary={summary} innings={undefined} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function resultLabel(result: MatchSummary['result']): string {
  switch (result) {
    case 'CHASING_WON':
      return 'Chasing side won';
    case 'DEFENDING_WON':
      return 'Defending side won';
    case 'TIE':
      return 'Match tied';
    default:
      return 'Result unavailable';
  }
}
