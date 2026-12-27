'use client';

import * as React from 'react';
import { Bot, History, ListTree } from 'lucide-react';
import { describeBall, type BallEvent, type MatchSummary } from '@krikbuzz/shared';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { BallDot } from '@/features/matches/ball-strip';
import { cn } from '@/lib/utils';

interface BallTimelineProps {
  match: MatchSummary;
  balls: BallEvent[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  /** AI commentary keyed by ball sequence (persisted + realtime). */
  commentary?: Record<number, string>;
  /** Deliveries whose commentary generation failed (never shown as commentary). */
  failedSequences?: number[];
}

/**
 * Ball-by-ball timeline from persisted deliveries (newest first). Shows
 * over.delivery notation, the delivery label and a short description, with
 * dividers when the innings or cycle changes.
 */
export function BallTimeline({
  match,
  balls,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  commentary = {},
  failedSequences = [],
}: BallTimelineProps) {
  const failedSet = React.useMemo(() => new Set(failedSequences), [failedSequences]);
  const newestSequence = balls.length > 0 ? balls[balls.length - 1]!.sequence : 0;
  const inningsNumberById = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const inn of match.innings) map.set(inn.id, inn.inningsNumber);
    return map;
  }, [match.innings]);

  const newestFirst = React.useMemo(() => [...balls].reverse(), [balls]);

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ListTree className="h-4 w-4 text-accent" aria-hidden="true" />
            Ball-by-ball timeline
          </CardTitle>
          <CardDescription>
            {balls.length > 0
              ? `${balls.length} deliveries loaded · latest sequence #${balls[balls.length - 1]!.sequence}`
              : 'Every committed delivery appears here in order.'}
          </CardDescription>
        </div>
        {hasOlder && (
          <Button variant="secondary" size="sm" onClick={onLoadOlder} disabled={loadingOlder}>
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            {loadingOlder ? 'Loading…' : 'Load older'}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {balls.length === 0 ? (
          <EmptyState
            className="border-0 bg-transparent py-8"
            icon={ListTree}
            title="No deliveries yet"
            description="The demo match will start producing deliveries automatically. This timeline updates as each ball is committed to the database."
          />
        ) : (
          <ol
            className="max-h-[520px] scrollbar-thin space-y-1.5 overflow-y-auto pr-1"
            aria-label="Ball-by-ball timeline"
          >
            {newestFirst.map((ball, i) => {
              const newer = newestFirst[i - 1];
              const showInningsDivider = newer && newer.inningsId !== ball.inningsId;
              const showCycleDivider = newer && newer.cycleNumber !== ball.cycleNumber;
              const inningsNumber = inningsNumberById.get(ball.inningsId);
              return (
                <React.Fragment key={ball.id}>
                  {showCycleDivider && (
                    <li className="flex items-center gap-2 py-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
                      <span className="h-px flex-1 bg-border" />
                      Cycle {newer.cycleNumber} completed
                      <span className="h-px flex-1 bg-border" />
                    </li>
                  )}
                  {showInningsDivider && !showCycleDivider && (
                    <li className="flex items-center gap-2 py-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
                      <span className="h-px flex-1 bg-border" />
                      End of innings{' '}
                      {newer.inningsId ? (inningsNumberById.get(newer.inningsId) ?? '') : ''}
                      <span className="h-px flex-1 bg-border" />
                    </li>
                  )}
                  <li
                    className={cn(
                      'flex items-center gap-3 rounded-[10px] border border-border/70 bg-surface-secondary/50 px-3 py-2',
                      ball.cycleNumber !== match.cycleNumber && 'opacity-70',
                    )}
                  >
                    <span className="tabular w-14 shrink-0 font-mono text-[11px] text-muted">
                      {ball.overNumber}.{ball.deliveryNumber}
                    </span>
                    <BallDot ball={ball} index={i} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-foreground">{describeBall(ball)}</p>
                      {commentary[ball.sequence] ? (
                        <p
                          className="mt-0.5 flex items-start gap-1 text-xs leading-relaxed text-info"
                          data-testid="commentary-line"
                          data-seq={ball.sequence}
                        >
                          <Bot className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{commentary[ball.sequence]}</span>
                        </p>
                      ) : failedSet.has(ball.sequence) ? (
                        <p
                          className="mt-0.5 text-[11px] text-muted italic"
                          data-testid="commentary-unavailable"
                        >
                          AI commentary unavailable for this delivery.
                        </p>
                      ) : ball.sequence >= newestSequence - 1 && ball.sequence > 0 ? (
                        <p
                          className="mt-0.5 text-[11px] text-muted italic"
                          data-testid="commentary-pending"
                        >
                          AI commentary pending…
                        </p>
                      ) : null}
                      <p className="tabular font-mono text-[11px] text-muted">
                        seq #{ball.sequence}
                        {inningsNumber ? ` · innings ${inningsNumber}` : ''}
                        {ball.cycleNumber !== match.cycleNumber
                          ? ` · cycle ${ball.cycleNumber}`
                          : ''}
                        {' · '}
                        {ball.totalRuns} {ball.totalRuns === 1 ? 'run' : 'runs'}
                        {!ball.isLegal ? ' · not a legal ball' : ''}
                      </p>
                    </div>
                    {ball.wicketType && <Badge variant="live">Wicket</Badge>}
                  </li>
                </React.Fragment>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
