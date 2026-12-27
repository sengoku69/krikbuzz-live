'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Bot, CircleDot, Gauge, RefreshCw, Users } from 'lucide-react';
import type { MatchSummary, MatchResult } from '@krikbuzz/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { StatusBadge, TeamBadge } from '@/features/matches/match-bits';
import { LastSixStrip } from '@/features/matches/ball-strip';
import { BallTimeline } from '@/features/matches/ball-timeline';
import { useLiveMatch } from '@/hooks/use-live-match';
import { useLiveMatchSocket } from '@/hooks/use-live-match-socket';
import { ConnectionStatusBadge, RealtimeTransportNote } from '@/features/matches/realtime-status';
import { PredictionPanel } from '@/features/predictions/prediction-panel';
import { LeaderboardPreview } from '@/features/leaderboard/leaderboard-preview';
import { ChatPanel } from '@/features/chat/chat-panel';
import { InningsSummariesPanel } from '@/features/matches/innings-summaries-panel';
import { fetchCommentaryHistory } from '@/services/companion.service';
import { computeRunRate, formatOvers } from '@/lib/utils';

function resultText(result: MatchResult): string {
  switch (result) {
    case 'CHASING_WON':
      return 'Chasing side won';
    case 'DEFENDING_WON':
      return 'Defending side won';
    case 'TIE':
      return 'Match tied';
    default:
      return 'In progress';
  }
}

function Scoreboard({ match, isStale }: { match: MatchSummary; isStale: boolean }) {
  const currentInnings = match.innings.find((i) => i.inningsNumber === match.currentInnings);
  const first = match.innings.find((i) => i.inningsNumber === 1);
  const second = match.innings.find((i) => i.inningsNumber === 2);
  const isLive = match.status === 'LIVE';
  const crr = computeRunRate(match.currentScore, match.legalBalls);

  let requiredRate: number | null = null;
  if (
    match.currentInnings === 2 &&
    first &&
    match.runsRequired !== null &&
    match.ballsRemaining > 0
  ) {
    requiredRate = Math.round(((match.runsRequired * 6) / match.ballsRemaining) * 100) / 100;
  }

  const status = match.simulator.paused && isLive ? 'paused' : match.status;

  return (
    <Card className="relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(700px 300px at 100% 0%, rgb(185 243 107 / 0.08), transparent 60%), radial-gradient(500px 260px at 0% 100%, rgb(84 184 232 / 0.08), transparent 60%)',
        }}
        aria-hidden="true"
      />
      <CardContent className="relative space-y-6 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {status === 'paused' ? (
              <Badge variant="warning">Simulator paused</Badge>
            ) : (
              <StatusBadge status={match.status} />
            )}
            <span className="text-xs text-muted">{match.venue ?? 'Venue TBD'}</span>
            {isStale && (
              <Badge variant="warning" className="gap-1">
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                Reconnecting…
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted">
            <span>Cycle {match.cycleNumber}</span>
            <span aria-hidden="true">·</span>
            <span>
              {match.currentInnings > 0 ? `Innings ${match.currentInnings}` : 'Not started'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular font-mono">#{match.sequence}</span>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
          <div className="flex items-center gap-3">
            <TeamBadge team={match.homeTeam} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-foreground">
                {match.homeTeam.name}
              </p>
              <p className="text-xs text-muted">Home</p>
            </div>
          </div>
          <div className="text-center">
            <p className="text-xs font-semibold tracking-[0.18em] text-muted uppercase">vs</p>
            {isLive && status !== 'paused' && (
              <p className="mt-1 text-xs font-medium text-live">In progress</p>
            )}
          </div>
          <div className="flex items-center gap-3 sm:justify-end">
            <div className="min-w-0 sm:order-2">
              <p className="truncate text-base font-semibold text-foreground">
                {match.awayTeam.name}
              </p>
              <p className="text-xs text-muted">Away</p>
            </div>
            <TeamBadge team={match.awayTeam} size="lg" />
          </div>
        </div>

        {/* Big scoreboard */}
        <div className="rounded-[14px] border border-border bg-surface-secondary/70 p-5 text-center">
          {currentInnings ? (
            <>
              <p className="text-xs font-semibold tracking-[0.18em] text-muted uppercase">
                {currentInnings.battingTeam.name} batting
              </p>
              <p
                className="tabular mt-2 font-mono text-5xl font-extrabold tracking-tight text-foreground sm:text-6xl"
                data-testid="live-score"
              >
                {match.currentScore}
                <span className="text-muted">/</span>
                {match.wickets}
              </p>
              <p className="tabular mt-2 font-mono text-sm text-muted" data-testid="live-overs">
                {formatOvers(match.legalBalls)} overs · CRR {crr.toFixed(2)}
                {match.currentInnings === 2 && match.runsRequired !== null && (
                  <>
                    {' '}
                    · RRR {requiredRate !== null ? requiredRate.toFixed(2) : '—'} · Need{' '}
                    {match.runsRequired} {match.runsRequired === 1 ? 'run' : 'runs'} from{' '}
                    {match.ballsRemaining} {match.ballsRemaining === 1 ? 'ball' : 'balls'}
                  </>
                )}
              </p>
              {match.result && match.result !== 'IN_PROGRESS' && (
                <p className="mt-3 inline-flex items-center rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
                  Last cycle result: {resultText(match.result)}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-xs font-semibold tracking-[0.18em] text-muted uppercase">
                Match yet to begin
              </p>
              <p className="tabular mt-2 font-mono text-4xl font-extrabold text-muted">0/0</p>
              <p className="mt-2 text-sm text-muted">
                The simulator starts producing deliveries automatically.
              </p>
            </>
          )}
        </div>

        {/* Innings summary */}
        {(first || second) && (
          <div className="grid gap-3 sm:grid-cols-2">
            {[first, second].filter(Boolean).map((inn) => (
              <div
                key={inn!.id}
                className="rounded-[10px] border border-border bg-surface-secondary/50 px-4 py-3"
              >
                <p className="flex items-center justify-between text-xs text-muted">
                  <span>
                    Innings {inn!.inningsNumber} — {inn!.battingTeam.name}
                  </span>
                  {inn!.status === 'COMPLETED' && <span className="text-success">Completed</span>}
                </p>
                <p className="tabular mt-1 font-mono text-lg font-bold text-foreground">
                  {inn!.totalRuns}/{inn!.wickets}{' '}
                  <span className="text-xs font-normal text-muted">
                    ({formatOvers(inn!.legalBalls)} ov)
                  </span>
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MatchMeta({ match }: { match: MatchSummary }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[
        { icon: CircleDot, label: 'Legal balls', value: String(match.legalBalls) },
        {
          icon: Gauge,
          label: 'Run rate',
          value: computeRunRate(match.currentScore, match.legalBalls).toFixed(2),
        },
        { icon: Users, label: 'Wickets', value: String(match.wickets) },
        { icon: Activity, label: 'Sequence', value: `#${match.sequence}` },
      ].map((stat) => (
        <div key={stat.label} className="rounded-[14px] border border-border bg-surface p-4">
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <stat.icon className="h-3.5 w-3.5" aria-hidden="true" />
            {stat.label}
          </div>
          <p className="tabular mt-1.5 font-mono text-xl font-bold text-foreground">{stat.value}</p>
        </div>
      ))}
    </div>
  );
}

function BattersPanel({ match }: { match: MatchSummary }) {
  const { striker, nonStriker } = match.batting;
  if (!striker && !nonStriker) {
    return (
      <EmptyState
        className="border-0 bg-transparent py-6"
        icon={Users}
        title="Batting card awaits first ball"
        description="Striker and non-striker will appear here once the innings begins."
      />
    );
  }
  return (
    <div className="space-y-2">
      {[striker, nonStriker].filter(Boolean).map((batter, index) => (
        <div
          key={batter!.player!.id}
          className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">
              {batter!.player!.name}
              {index === 0 && !batter!.out && (
                <span className="ml-2 text-xs font-medium text-accent">*</span>
              )}
            </p>
            <p className="text-xs text-muted">
              {batter!.out ? 'Out' : index === 0 ? 'On strike' : 'Non-striker'}
            </p>
          </div>
          <div className="text-right">
            <p className="tabular font-mono text-base font-bold text-foreground">
              {batter!.runs}
              <span className="text-xs font-normal text-muted">({batter!.balls})</span>
            </p>
            <p className="tabular font-mono text-[11px] text-muted">
              {batter!.fours}×4 · {batter!.sixes}×6
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function BowlerPanel({ match }: { match: MatchSummary }) {
  const bowler = match.bowler;
  if (!bowler) {
    return (
      <EmptyState
        className="border-0 bg-transparent py-6"
        icon={CircleDot}
        title="Bowling figures awaiting"
        description="The current bowler's figures will appear once the innings begins."
      />
    );
  }
  return (
    <div className="rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3">
      <p className="truncate text-sm font-semibold text-foreground">{bowler.player!.name}</p>
      <p className="mt-1 text-xs text-muted">Current bowler</p>
      <div className="mt-3 grid grid-cols-4 gap-2 text-center">
        {[
          { label: 'O', value: formatOvers(bowler.legalBalls) },
          { label: 'R', value: String(bowler.runsConceded) },
          { label: 'W', value: String(bowler.wickets) },
          { label: 'Mdns', value: String(bowler.maidens) },
        ].map((cell) => (
          <div
            key={cell.label}
            className="rounded-[8px] border border-border/70 bg-surface px-1 py-1.5"
          >
            <p className="tabular font-mono text-sm font-bold text-foreground">{cell.value}</p>
            <p className="text-[10px] text-muted">{cell.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MatchCentreView() {
  const params = useParams<{ id: string }>();
  const matchId = params.id;
  const queryClient = useQueryClient();

  // Canonical match state from REST (scoreboard, batters, bowler, result).
  const { data: match, isLoading, isError, refetch } = useLiveMatch(matchId, { poll: false });
  // Native WebSocket ball feed (replaces the Phase 2 polling transport).
  const socket = useLiveMatchSocket(matchId, Boolean(match));

  // Whenever a committed ball arrives over the socket, refresh the canonical
  // server-computed match summary so the scoreboard reflects persisted state.
  const lastRefetchedSeq = React.useRef(0);
  React.useEffect(() => {
    if (socket.lastSequence > lastRefetchedSeq.current) {
      lastRefetchedSeq.current = socket.lastSequence;
      void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['prediction-state', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['leaderboard', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['commentary', matchId] });
      void queryClient.invalidateQueries({ queryKey: ['summaries', matchId] });
    }
  }, [socket.lastSequence, queryClient, matchId]);

  // Realtime AI innings summary events update the cached summaries instantly.
  React.useEffect(() => {
    for (const summary of Object.values(socket.summaries)) {
      queryClient.setQueryData<{ summaries: (typeof summary)[] } | undefined>(
        ['summaries', matchId, summary.cycleNumber],
        (previous) => {
          if (!previous) return previous;
          const others = previous.summaries.filter((s) => s.inningsId !== summary.inningsId);
          return {
            ...previous,
            summaries: [...others, summary].sort((a, b) => a.inningsNumber - b.inningsNumber),
          };
        },
      );
    }
  }, [socket.summaries, queryClient, matchId]);

  // AI commentary: persisted lines + realtime socket events (keyed by sequence).
  const commentaryQuery = useQuery({
    queryKey: ['commentary', matchId],
    queryFn: ({ signal }) => fetchCommentaryHistory(matchId, { limit: 50, signal }),
    staleTime: 0,
    retry: false,
    refetchInterval: 15000,
  });
  const commentaryMap = React.useMemo(() => {
    const map: Record<number, string> = {};
    for (const c of commentaryQuery.data?.commentary ?? []) map[c.seq] = c.commentary;
    for (const [seq, text] of Object.entries(socket.commentary)) map[Number(seq)] = text;
    return map;
  }, [commentaryQuery.data, socket.commentary]);

  // Polite screen-reader announcement for score / wicket changes (not every tick).
  const [announcement, setAnnouncement] = React.useState('');
  const prevAnnouncementRef = React.useRef<{
    seq: number;
    wickets: number;
    runs: number;
  } | null>(null);
  React.useEffect(() => {
    if (!match) return;
    const prev = prevAnnouncementRef.current;
    if (prev && match.sequence !== prev.seq) {
      setAnnouncement(
        match.wickets > prev.wickets
          ? `Wicket! ${match.currentScore}/${match.wickets} after ${formatOvers(match.legalBalls)} overs.`
          : `Score ${match.currentScore}/${match.wickets} after ${formatOvers(match.legalBalls)} overs.`,
      );
    }
    prevAnnouncementRef.current = {
      seq: match.sequence,
      wickets: match.wickets,
      runs: match.currentScore,
    };
  }, [match]);

  if (isLoading) return <PageSkeleton />;
  if (isError && !match) {
    return (
      <ErrorState
        description="We couldn't load this match. The API or database may be unavailable."
        onRetry={() => void refetch()}
      />
    );
  }
  if (!match) {
    return (
      <ErrorState description="This match could not be found." onRetry={() => void refetch()} />
    );
  }

  // The socket's last sequence is authoritative for realtime freshness; a
  // mismatch with the REST sequence means the next summary refetch is pending.
  const isStale = isError;

  return (
    <div className="min-w-0 space-y-6">
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-[0.16em] text-accent uppercase">
            Live Match Centre
            {match.id === 'demo' && (
              <Badge variant="info" className="tracking-normal normal-case">
                Demo · simulated feed
              </Badge>
            )}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {match.title}
          </h1>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <ConnectionStatusBadge
            status={socket.status}
            lastEventAt={socket.lastEventAt}
            reconnectAttempt={socket.reconnectAttempt}
          />
        </div>
      </div>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* Main column */}
        <div className="min-w-0 space-y-6">
          <Scoreboard match={match} isStale={isStale} />
          <MatchMeta match={match} />

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Batters</CardTitle>
              </CardHeader>
              <CardContent>
                <BattersPanel match={match} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Bowler</CardTitle>
              </CardHeader>
              <CardContent>
                <BowlerPanel match={match} />
              </CardContent>
            </Card>
          </div>

          {/* Last six deliveries */}
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <CardTitle className="text-sm">Last six deliveries</CardTitle>
              <span className="text-[11px] text-muted">
                {match.currentInnings > 0 ? `Innings ${match.currentInnings}` : ''}
              </span>
            </CardHeader>
            <CardContent className="space-y-3">
              <LastSixStrip balls={socket.balls.length > 0 ? socket.balls : match.recentBalls} />
              <RealtimeTransportNote status={socket.status} />
            </CardContent>
          </Card>

          <InningsSummariesPanel match={match} socketSummaries={socket.summaries} />

          <BallTimeline
            match={match}
            balls={socket.balls}
            hasOlder={false}
            loadingOlder={false}
            onLoadOlder={() => undefined}
            commentary={commentaryMap}
            failedSequences={commentaryQuery.data?.failedSequences ?? []}
          />
        </div>

        {/* Contextual right column */}
        <div className="space-y-4">
          <PredictionPanel matchId={matchId} />
          <LeaderboardPreview matchId={matchId} />
          <ChatPanel matchId={matchId} compact />
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Bot className="h-4 w-4 text-accent" aria-hidden="true" />
                Ask the Match
              </CardTitle>
              <Badge variant="accent">AI</Badge>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm leading-relaxed text-muted">
                Ask about the score, run rate, top scorer or the last over — answered only from the
                stored match data.
              </p>
              <Button asChild size="sm" variant="secondary" className="w-full">
                <Link href="/ask">Open the match assistant</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
