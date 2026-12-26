import { describeBall, type BallEvent } from '@krikbuzz/shared';
import { cn } from '@/lib/utils';

/** Colour treatment for a delivery label in the last-six strip. */
export function ballTone(ball: BallEvent): string {
  if (ball.wicketType) return 'border-live/60 bg-live/15 text-live';
  if (ball.extraType === 'WIDE' || ball.extraType === 'NO_BALL') {
    return 'border-warning/50 bg-warning/10 text-warning';
  }
  if (ball.battingRuns === 6) return 'border-accent/60 bg-accent/15 text-accent';
  if (ball.battingRuns === 4) return 'border-info/60 bg-info/15 text-info';
  if (ball.totalRuns === 0) return 'border-border bg-surface-elevated text-muted';
  return 'border-border bg-surface-secondary text-foreground';
}

export function BallDot({ ball, index }: { ball: BallEvent; index: number }) {
  return (
    <span
      className={cn(
        'tabular flex h-10 w-10 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold',
        ballTone(ball),
      )}
      title={`${ball.overNumber}.${ball.deliveryNumber} — ${describeBall(ball)}`}
      aria-label={`Ball ${index + 1}: ${describeBall(ball)}`}
    >
      {ball.label}
    </span>
  );
}

/** The last six deliveries of the current cycle, oldest to newest. */
export function LastSixStrip({ balls }: { balls: BallEvent[] }) {
  const lastSix = balls.slice(-6);
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1">
      {lastSix.length === 0 ? (
        <>
          {Array.from({ length: 6 }).map((_, i) => (
            <span
              key={i}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-xs text-muted"
              aria-label="No delivery recorded"
            >
              –
            </span>
          ))}
          <span className="ml-2 text-xs text-muted">No balls bowled yet</span>
        </>
      ) : (
        lastSix.map((ball, i) => <BallDot key={ball.id} ball={ball} index={i} />)
      )}
    </div>
  );
}
