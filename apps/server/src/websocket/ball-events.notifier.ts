import type { BallEvent } from '@krikbuzz/shared';

/**
 * Publish-after-commit hook.
 *
 * `processDelivery` calls `notifyBallCommitted(ball)` only after its database
 * transaction has committed, so the realtime layer never sees a ball that was
 * rolled back. The server wires this to the Redis publisher; tests can replace
 * it with a recorder.
 */
export type BallCommittedListener = (ball: BallEvent) => void;

const listeners = new Set<BallCommittedListener>();

export function onBallCommitted(listener: BallCommittedListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function notifyBallCommitted(ball: BallEvent): void {
  for (const listener of listeners) {
    try {
      listener(ball);
    } catch {
      // A realtime notification failure must never fail ball processing.
    }
  }
}

export function clearBallCommittedListeners(): void {
  listeners.clear();
}
