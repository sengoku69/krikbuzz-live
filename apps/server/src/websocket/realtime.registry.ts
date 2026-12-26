import type { BallFeedServer } from './websocket.server.js';

/**
 * Process-wide registry for the ball feed WebSocket server so REST routes
 * (readiness, admin overview) can report realtime state and tests can access
 * the hub.
 */
let current: BallFeedServer | null = null;

export function setBallFeedServer(server: BallFeedServer | null): void {
  current = server;
}

export function getBallFeedServer(): BallFeedServer | null {
  return current;
}

export function getRealtimeHub() {
  return current?.hub ?? null;
}
