import { cn, formatOvers } from '@/lib/utils';
import type { MatchStatus, TeamSummary } from '@krikbuzz/shared';

export function StatusBadge({ status }: { status: MatchStatus }) {
  if (status === 'LIVE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-live/40 bg-live/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-live uppercase">
        <span className="animate-live-dot h-1.5 w-1.5 rounded-full bg-live" aria-hidden="true" />
        Live
      </span>
    );
  }
  if (status === 'UPCOMING') {
    return (
      <span className="inline-flex items-center rounded-full border border-info/40 bg-info/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-info uppercase">
        Upcoming
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-elevated px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
      Completed
    </span>
  );
}

export function TeamBadge({ team, size = 'md' }: { team: TeamSummary; size?: 'sm' | 'md' | 'lg' }) {
  const dims =
    size === 'lg'
      ? 'h-12 w-12 text-sm'
      : size === 'sm'
        ? 'h-8 w-8 text-[10px]'
        : 'h-10 w-10 text-xs';
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full border border-border bg-surface-elevated font-bold text-foreground',
        dims,
      )}
      style={
        team.primaryColor
          ? { borderColor: `${team.primaryColor}55`, color: team.primaryColor }
          : undefined
      }
      aria-hidden="true"
    >
      {team.shortName}
    </span>
  );
}

export function ScoreLine({
  team,
  runs,
  wickets,
  legalBalls,
  live,
}: {
  team: TeamSummary;
  runs: number;
  wickets: number;
  legalBalls: number;
  live?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <TeamBadge team={team} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">{team.name}</p>
          <p className="text-xs text-muted">{team.shortName}</p>
        </div>
      </div>
      <div className="text-right">
        <p className="tabular font-mono text-xl font-bold text-foreground">
          {runs}/{wickets}
        </p>
        <p className="tabular font-mono text-xs text-muted">
          {formatOvers(legalBalls)} ov{live ? ' · batting' : ''}
        </p>
      </div>
    </div>
  );
}
