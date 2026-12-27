export const APP_NAME = 'KRIKBUZZ LIVE';
export const APP_TAGLINE = 'Real-time cricket match centre';

/** Public API route prefixes. Keep in sync with docs/API.md. */
export const API_ROUTES = {
  health: '/api/health',
  signup: '/api/auth/signup',
  login: '/api/auth/login',
  logout: '/api/auth/logout',
  me: '/api/auth/me',
  matches: '/api/matches',
  match: (id: string) => `/api/matches/${encodeURIComponent(id)}`,
  matchBalls: (id: string, since = 0) =>
    `/api/matches/${encodeURIComponent(id)}/balls?since=${since}`,
  predictions: (id: string) => `/api/matches/${encodeURIComponent(id)}/predictions`,
  leaderboard: (id: string) => `/api/matches/${encodeURIComponent(id)}/leaderboard`,
  chat: (id: string) => `/api/matches/${encodeURIComponent(id)}/chat`,
  ask: (id: string) => `/api/matches/${encodeURIComponent(id)}/ask`,
  simulate: (id: string) => `/api/matches/${encodeURIComponent(id)}/simulate`,
  commentary: (id: string) => `/api/matches/${encodeURIComponent(id)}/commentary`,
  summaries: (id: string) => `/api/matches/${encodeURIComponent(id)}/summaries`,
  profile: '/api/profile',
  pushConfig: '/api/push/config',
  pushSubscribe: '/api/push/subscribe',
  pushPreferences: '/api/push/preferences',
  pushTest: '/api/push/test',
  metrics: '/api/metrics',
} as const;

/** WebSocket event types (server → client unless noted). */
export const WS_EVENT_TYPES = {
  ball: 'ball',
  subscribed: 'subscribed',
  replay: 'replay',
  chat: 'chat',
  commentary: 'commentary',
  /** AI innings summary published when a completed innings summary is generated. */
  summary: 'summary',
  error: 'error',
  ping: 'ping',
  pong: 'pong',
  /** Client → server heartbeat reply. */
  clientPong: 'client_pong',
} as const;

/** WebSocket close codes used by the Krikbuzz server. */
export const WS_CLOSE_CODES = {
  normal: 1000,
  goingAway: 1001,
  protocolError: 1002,
  unsupportedData: 1003,
  policyViolation: 1008,
  messageTooBig: 1009,
  invalidPayload: 1007,
  tryAgainLater: 1013,
} as const;

/** Redis Pub/Sub channel naming. */
export const REDIS_CHANNELS = {
  matchBalls: (matchId: string) => `krikbuzz:match:${matchId}:balls`,
  matchChat: (matchId: string) => `krikbuzz:match:${matchId}:chat`,
  matchCommentary: (matchId: string) => `krikbuzz:match:${matchId}:commentary`,
  matchSummary: (matchId: string) => `krikbuzz:match:${matchId}:summary`,
  /** Pattern used by the subscriber connection to receive every match's ball channel. */
  matchBallsPattern: 'krikbuzz:match:*:balls',
  matchChatPattern: 'krikbuzz:match:*:chat',
  matchCommentaryPattern: 'krikbuzz:match:*:commentary',
  matchSummaryPattern: 'krikbuzz:match:*:summary',
} as const;

/** Maximum URL length accepted on the WebSocket upgrade request. */
export const WS_MAX_URL_LENGTH = 2048;
/** WebSocket protocol-level ping interval (server → client). */
export const WS_HEARTBEAT_INTERVAL_MS = 30_000;
/** A connection is terminated when no pong arrives within this window. */
export const WS_HEARTBEAT_TIMEOUT_MS = 10_000;
/** Maximum messages a client may send per minute before being rate-limited. */
export const WS_MAX_CLIENT_MESSAGES_PER_MINUTE = 30;
/** Maximum pending outbound bytes per connection before the consumer is considered slow. */
export const WS_MAX_BUFFERED_BYTES = 1024 * 1024;

/** Error codes returned in API error bodies. */
export const ERROR_CODES = {
  validation: 'VALIDATION_ERROR',
  unauthorized: 'UNAUTHORIZED',
  forbidden: 'FORBIDDEN',
  notFound: 'NOT_FOUND',
  conflict: 'CONFLICT',
  rateLimited: 'RATE_LIMITED',
  internal: 'INTERNAL_ERROR',
  badRequest: 'BAD_REQUEST',
} as const;
