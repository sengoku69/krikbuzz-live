/** Delivery rules shared by the cricket engine, simulator and UI. */
export const BALLS_PER_OVER = 6;

/** Wickets that end an innings (all out). */
export const WICKETS_ALL_OUT = 10;

/** Maximum overs per innings for a T20-style demo match. */
export const MAX_OVERS_PER_INNINGS = 20;

/** Maximum legal deliveries in an innings. */
export const MAX_LEGAL_BALLS_PER_INNINGS = BALLS_PER_OVER * MAX_OVERS_PER_INNINGS;

/** Fan chat rate limit: N messages per window (per user, Redis-distributed). */
export const CHAT_RATE_LIMIT_MAX_MESSAGES = 5;
export const CHAT_RATE_LIMIT_WINDOW_SECONDS = 10;

/** Ask the Match rate limit: N questions per window (per user, Redis-distributed). */
export const ASK_RATE_LIMIT_MAX_QUESTIONS = 10;
export const ASK_RATE_LIMIT_WINDOW_SECONDS = 60;

/** Maximum characters accepted in a chat message. */
export const CHAT_MESSAGE_MAX_LENGTH = 500;

/** Minimum interval between two simulated balls (ms). */
export const MIN_SIMULATION_INTERVAL_MS = 500;
export const DEFAULT_SIMULATION_INTERVAL_MS = 3000;

/** Identifier of the always-running demo match. */
export const DEMO_MATCH_ID = 'demo';

/** Default PostgreSQL advisory lock key for the single simulator worker. */
export const DEFAULT_SIMULATOR_LOCK_KEY = 727001;

/** Maximum number of recent balls returned in the match live payload. */
export const RECENT_BALLS_LIMIT = 30;

/** Number of recent deliveries shown in the "last six" strip. */
export const LAST_SIX_LIMIT = 6;

/** Wicket types credited to the bowler. */
export const BOWLER_WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'HIT_WICKET'] as const;

/** Wicket types that do NOT count as a dismissal (no wicket added). */
export const NON_WICKET_DISMISSALS = ['RETIRED_HURT'] as const;
