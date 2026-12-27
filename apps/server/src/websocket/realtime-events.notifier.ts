import type {
  BallSocketEvent,
  ChatSocketEvent,
  CommentarySocketEvent,
  InningsSummarySocketEvent,
} from '@krikbuzz/shared';

export type RealtimeServerEvent =
  BallSocketEvent | ChatSocketEvent | CommentarySocketEvent | InningsSummarySocketEvent;
export type RealtimeEventSink = (matchId: string, event: RealtimeServerEvent) => void;

let sink: RealtimeEventSink | null = null;

/** Wires the process-wide sink used to publish chat/commentary realtime events. */
export function setRealtimeEventSink(next: RealtimeEventSink | null): void {
  sink = next;
}

/** Publishes a realtime event (chat / commentary) after its DB commit. */
export function emitRealtimeEvent(matchId: string, event: RealtimeServerEvent): void {
  try {
    sink?.(matchId, event);
  } catch {
    // Realtime notification failures must never fail persistence.
  }
}
