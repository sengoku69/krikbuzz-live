'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Gauge,
  Pause,
  Play,
  Radio,
  Shield,
  SkipForward,
  Users,
  Wifi,
} from 'lucide-react';
import { DEMO_MATCH_ID, type SimulatorState } from '@krikbuzz/shared';
import { apiRequest, ApiError } from '@/services/api-client';
import { simulateMatch } from '@/services/matches.service';
import { useAuth } from '@/hooks/use-auth';
import { usePageVisible } from '@/hooks/use-live-match';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { toast } from 'sonner';
import { formatDateTime, formatOvers as formatOversShared } from '@/lib/utils';

interface AdminOverview {
  overview: {
    users: { total: number; fans: number; admins: number };
    matches: { total: number; live: number };
    events: { balls: number; predictions: number; chatMessages: number };
    realtime: {
      connectedClients: number;
      subscribedClients: number;
      websocketEnabled: boolean;
      redisPublisherReady: boolean;
      redisSubscriberReady: boolean;
      redisConnected: boolean;
      degraded: boolean;
    };
    commentary: {
      counts: { pending: number; processing: number; completed: number; failed: number };
      oldestOpen: {
        seq: number;
        status: string;
        attempts: number;
        createdAt: string;
        lastErrorCode: string | null;
      } | null;
      lastFailure: { seq: number; attempts: number; errorCode: string | null; at: string } | null;
      lastCompleted: { seq: number; at: string | null } | null;
    };
    ai: { configured: boolean; provider: string | null; model: string | null };
    demoMatch: {
      id: string;
      status: string;
      cycleNumber: number;
      currentInnings: number;
      currentScore: number;
      wickets: number;
      legalBalls: number;
      sequence: number;
      lastBallAt: string | null;
      result: string | null;
    } | null;
    simulator: SimulatorState | null;
  };
}

export function AdminView() {
  const { user, isLoading: authLoading } = useAuth();
  const visible = usePageVisible();
  const [pendingAction, setPendingAction] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['admin', 'overview'],
    enabled: user?.role === 'ADMIN',
    queryFn: ({ signal }) => apiRequest<AdminOverview>('/api/admin/overview', { signal }),
    retry: false,
    refetchInterval: visible && user?.role === 'ADMIN' ? 1500 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  const runAction = React.useCallback(
    async (action: 'step' | 'pause' | 'resume') => {
      setPendingAction(action);
      setActionError(null);
      try {
        const res = await simulateMatch(DEMO_MATCH_ID, action);
        if (action === 'pause') toast.success('Simulator paused');
        if (action === 'resume') toast.success('Simulator resumed');
        if (action === 'step')
          toast.success(res.ball ? `Delivered ball #${res.ball.sequence}` : 'Step complete');
        await overviewQuery.refetch();
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : 'The simulator action could not be completed.';
        setActionError(message);
        toast.error(message);
      } finally {
        setPendingAction(null);
      }
    },
    [overviewQuery],
  );

  if (authLoading) return <PageSkeleton />;

  if (!user) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Admin Dashboard</h1>
        <EmptyState
          icon={Shield}
          title="Administrator access required"
          description="Log in with an administrator account to view match management, simulation controls and system health."
          action={
            <Button asChild>
              <Link href="/login">Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (user.role !== 'ADMIN') {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Admin Dashboard</h1>
        <EmptyState
          icon={Shield}
          title="You don't have administrator access"
          description="This area is restricted to administrator accounts. Admin-only actions are enforced on the server, not just hidden in the interface."
          action={
            <Button asChild variant="secondary">
              <Link href="/">Back to matches</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (overviewQuery.isLoading) return <PageSkeleton />;
  if (overviewQuery.isError) {
    const forbidden = overviewQuery.error instanceof ApiError && overviewQuery.error.status === 403;
    return (
      <ErrorState
        title={forbidden ? 'Access denied' : 'Unable to load overview'}
        description={
          forbidden
            ? 'Your account is not authorised to view admin data.'
            : 'The admin overview could not be loaded.'
        }
        onRetry={forbidden ? undefined : () => void overviewQuery.refetch()}
      />
    );
  }

  const o = overviewQuery.data!.overview;
  const sim = o.simulator;
  const demo = o.demoMatch;
  const busy = pendingAction !== null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">
            Administration
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Admin Dashboard
          </h1>
          <p className="text-sm text-muted">Signed in as {user.name} · Administrator</p>
        </div>
        <Badge variant="accent">
          <Shield className="h-3 w-3" aria-hidden="true" />
          Admin verified
        </Badge>
      </div>

      {/* Live stats from the database */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            icon: Users,
            label: 'Registered users',
            value: o.users.total,
            sub: `${o.users.fans} fans · ${o.users.admins} admins`,
          },
          {
            icon: Activity,
            label: 'Matches',
            value: o.matches.total,
            sub: `${o.matches.live} live now`,
          },
          {
            icon: Radio,
            label: 'Ball events stored',
            value: o.events.balls,
            sub: `${o.events.predictions} predictions · ${o.events.chatMessages} chat messages`,
          },
          {
            icon: Wifi,
            label: 'Realtime clients',
            value: o.realtime.connectedClients,
            sub: o.realtime.websocketEnabled
              ? `${o.realtime.subscribedClients} subscribed · ${o.realtime.redisConnected ? 'Redis Pub/Sub online' : 'Redis degraded'}`
              : 'WebSocket offline',
          },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardContent className="p-5">
              <div className="flex items-center gap-2 text-xs text-muted">
                <stat.icon className="h-3.5 w-3.5" aria-hidden="true" />
                {stat.label}
              </div>
              <p className="tabular mt-2 font-mono text-3xl font-bold text-foreground">
                {stat.value}
              </p>
              <p className="mt-1 text-xs text-muted">{stat.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Simulator controls */}
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Match simulation controls</CardTitle>
              <CardDescription>Drive the always-running demo match.</CardDescription>
            </div>
            {sim?.paused ? (
              <Badge variant="warning">Paused</Badge>
            ) : sim?.running ? (
              <Badge variant="success">Running</Badge>
            ) : (
              <Badge variant="default">Standby</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {actionError && (
              <div
                role="alert"
                className="rounded-[10px] border border-live/40 bg-live/10 px-3 py-2 text-xs text-live"
              >
                {actionError}
              </div>
            )}
            {demo ? (
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {[
                  { label: 'Status', value: demo.status },
                  { label: 'Cycle', value: `#${demo.cycleNumber}` },
                  { label: 'Innings', value: String(demo.currentInnings) },
                  {
                    label: 'Score',
                    value: `${demo.currentScore}/${demo.wickets} (${formatOversShared(demo.legalBalls)})`,
                  },
                ].map((cell) => (
                  <div
                    key={cell.label}
                    className="rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2"
                  >
                    <p className="text-[10px] tracking-wider text-muted uppercase">{cell.label}</p>
                    <p className="tabular mt-0.5 font-mono text-sm font-semibold text-foreground">
                      {cell.value}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">No demo match exists yet.</p>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !sim?.running || sim.paused}
                onClick={() => void runAction('pause')}
              >
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                {pendingAction === 'pause' ? 'Pausing…' : 'Pause'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !sim?.running || !sim.paused}
                onClick={() => void runAction('resume')}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {pendingAction === 'resume' ? 'Resuming…' : 'Resume'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !sim?.running}
                onClick={() => void runAction('step')}
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                {pendingAction === 'step' ? 'Stepping…' : 'Step'}
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={`/matches/${DEMO_MATCH_ID}`}>View match</Link>
              </Button>
            </div>

            <div className="space-y-2 text-xs text-muted">
              <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Last delivered sequence</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {sim ? `#${sim.lastSequence}` : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Last delivery timestamp</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {sim?.lastBallAt ? formatDateTime(sim.lastBallAt) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Interval</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {sim ? `${sim.intervalMs} ms` : '—'}
                </span>
              </div>
              {!sim?.running && (
                <p className="rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
                  Simulator worker is not running in this API process.
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Match state */}
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Demo match state</CardTitle>
              <CardDescription>
                Persisted state — the database is the source of truth.
              </CardDescription>
            </div>
            <Badge variant={demo?.status === 'LIVE' ? 'live' : 'default'}>
              {demo?.status ?? '—'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {demo ? (
              <>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  {[
                    { label: 'Current score', value: `${demo.currentScore}/${demo.wickets}` },
                    { label: 'Legal balls', value: String(demo.legalBalls) },
                    { label: 'Last sequence', value: `#${demo.sequence}` },
                    { label: 'Last cycle result', value: demo.result ?? '—' },
                  ].map((cell) => (
                    <div
                      key={cell.label}
                      className="rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2"
                    >
                      <p className="text-[10px] tracking-wider text-muted uppercase">
                        {cell.label}
                      </p>
                      <p className="tabular mt-0.5 font-mono text-sm font-semibold text-foreground">
                        {cell.value}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="text-xs leading-relaxed text-muted">
                  The demo match loops continuously: once both innings complete, a new cycle starts
                  while the full ball history is preserved and the sequence keeps increasing.
                </p>
              </>
            ) : (
              <EmptyState
                className="border-0 bg-transparent py-6"
                icon={Gauge}
                title="No demo match yet"
                description="The demo match is created automatically when the simulator starts."
              />
            )}
          </CardContent>
        </Card>

        {/* System health — every value is derived from live backend state */}
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">System health</CardTitle>
              <CardDescription>Live dependency status reported by the API.</CardDescription>
            </div>
            {o.realtime.degraded ? (
              <Badge variant="warning">Degraded</Badge>
            ) : (
              <Badge variant="success">Operational</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {[
              { label: 'API', value: 'Responding', ok: true },
              { label: 'Database', value: 'Connected (overview served from PostgreSQL)', ok: true },
              {
                label: 'Simulator worker',
                value: sim?.running ? (sim.paused ? 'Paused' : 'Running') : 'Not running here',
                ok: Boolean(sim?.running),
              },
              {
                label: 'Redis publisher',
                value: !o.realtime.websocketEnabled
                  ? 'Realtime disabled'
                  : o.realtime.redisPublisherReady
                    ? 'Connected'
                    : 'Degraded',
                ok: o.realtime.redisPublisherReady,
              },
              {
                label: 'Redis subscriber',
                value: !o.realtime.websocketEnabled
                  ? 'Realtime disabled'
                  : o.realtime.redisSubscriberReady
                    ? 'Connected'
                    : 'Degraded',
                ok: o.realtime.redisSubscriberReady,
              },
              {
                label: 'WebSocket server',
                value: o.realtime.websocketEnabled
                  ? `${o.realtime.connectedClients} connected · ${o.realtime.subscribedClients} subscribed`
                  : 'Offline',
                ok: o.realtime.websocketEnabled,
              },
              {
                label: 'AI provider',
                value: o.ai.configured
                  ? `${o.ai.provider} · ${o.ai.model}`
                  : 'Not configured — AI features disabled',
                ok: o.ai.configured,
              },
              {
                label: 'Chat moderation',
                value: o.ai.configured
                  ? 'Fail-closed (provider checked per message)'
                  : 'Fail-closed — posts rejected with 503',
                ok: o.ai.configured,
              },
            ].map((row) => (
              <div
                key={row.label}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-2.5"
              >
                <span className="text-muted">{row.label}</span>
                <span
                  className={`text-right font-medium ${row.ok ? 'text-success' : 'text-warning'}`}
                >
                  {row.value}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Commentary outbox health */}
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Commentary job health</CardTitle>
              <CardDescription>Durable outbox for one commentary record per ball.</CardDescription>
            </div>
            {o.commentary.counts.failed > 0 ? (
              <Badge variant="warning">Failures</Badge>
            ) : o.commentary.counts.pending + o.commentary.counts.processing > 0 ? (
              <Badge variant="info">Processing</Badge>
            ) : (
              <Badge variant="success">Caught up</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Pending', value: o.commentary.counts.pending },
                { label: 'Processing', value: o.commentary.counts.processing },
                { label: 'Completed', value: o.commentary.counts.completed },
                { label: 'Failed', value: o.commentary.counts.failed },
              ].map((cell) => (
                <div
                  key={cell.label}
                  className="rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2"
                >
                  <p className="text-[10px] tracking-wider text-muted uppercase">{cell.label}</p>
                  <p className="tabular mt-0.5 font-mono text-lg font-bold text-foreground">
                    {cell.value}
                  </p>
                </div>
              ))}
            </div>
            <div className="space-y-2 text-xs text-muted">
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Last completed</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {o.commentary.lastCompleted
                    ? `#${o.commentary.lastCompleted.seq}${o.commentary.lastCompleted.at ? ` · ${formatDateTime(o.commentary.lastCompleted.at)}` : ''}`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Oldest open job</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {o.commentary.oldestOpen
                    ? `#${o.commentary.oldestOpen.seq} · ${o.commentary.oldestOpen.status} · attempt ${o.commentary.oldestOpen.attempts}`
                    : 'None'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2">
                <span>Last failure</span>
                <span className="tabular font-mono font-semibold text-foreground">
                  {o.commentary.lastFailure
                    ? `#${o.commentary.lastFailure.seq} · ${o.commentary.lastFailure.errorCode ?? 'ERROR'} · ${o.commentary.lastFailure.attempts} attempts`
                    : 'None'}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Users & realtime */}
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Users & realtime connections</CardTitle>
              <CardDescription>Account and connection overview.</CardDescription>
            </div>
            <Badge variant={o.realtime.degraded ? 'warning' : 'info'}>
              {o.realtime.degraded ? 'Realtime degraded' : 'Realtime healthy'}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { label: 'Fans', value: o.users.fans },
              { label: 'Administrators', value: o.users.admins },
              { label: 'WebSocket clients connected', value: o.realtime.connectedClients },
              { label: 'Clients subscribed to matches', value: o.realtime.subscribedClients },
            ].map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between rounded-[10px] border border-border bg-surface-secondary/60 px-4 py-3 text-sm"
              >
                <span className="text-muted">{row.label}</span>
                <span className="tabular font-mono font-semibold text-foreground">{row.value}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
