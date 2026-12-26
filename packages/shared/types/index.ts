import type {
  ExtraType,
  InningsStatus,
  MatchStatus,
  ModerationStatus,
  PredictionBucket,
  Role,
  WicketType,
} from '../constants/enums.js';
import type { MatchResult } from './cricket.js';

export type {
  DeliveryInput,
  DeliveryOutcome,
  DismissedBatter,
  InningsState,
  MatchResult,
} from './cricket.js';

// ── Users & auth ─────────────────────────────────────────────────────────────

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

// ── Matches ──────────────────────────────────────────────────────────────────

export interface TeamSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string | null;
}

export interface PlayerSummary {
  id: string;
  name: string;
  shortName: string;
  role: string;
  teamId: string;
}

export interface InningsSummary {
  id: string;
  cycleNumber: number;
  inningsNumber: number;
  status: InningsStatus;
  battingTeam: TeamSummary;
  bowlingTeam: TeamSummary;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  startedAt: string | null;
  completedAt: string | null;
}

export interface BatterState {
  player: PlayerSummary | null;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface BowlerState {
  player: PlayerSummary | null;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  maidens: number;
}

export interface MatchSummary {
  id: string;
  title: string;
  venue: string | null;
  status: MatchStatus;
  homeTeam: TeamSummary;
  awayTeam: TeamSummary;
  /** Current match cycle (1-based); increments each time a demo cycle completes. */
  cycleNumber: number;
  currentInnings: number;
  currentScore: number;
  wickets: number;
  legalBalls: number;
  /** Last committed ball sequence for this match. Never resets. */
  sequence: number;
  /** Runs required by the chasing side (null when not applicable). */
  runsRequired: number | null;
  /** Legal balls remaining in the current innings. */
  ballsRemaining: number;
  /** Result once the match has been decided. */
  result: MatchResult | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Innings of the current cycle only. */
  innings: InningsSummary[];
  /** Current striker / non-striker and bowler, derived from persisted balls. */
  batting: { striker: BatterState | null; nonStriker: BatterState | null };
  bowler: BowlerState | null;
  /** Most recent committed deliveries for the current cycle, oldest first. */
  recentBalls: BallEvent[];
  /** True when the simulator worker is currently running this match. */
  simulator: SimulatorState;
}

// ── Balls ────────────────────────────────────────────────────────────────────

export interface BallEvent {
  id: string;
  matchId: string;
  inningsId: string;
  sequence: number;
  cycleNumber: number;
  overNumber: number;
  deliveryNumber: number;
  battingRuns: number;
  extras: number;
  totalRuns: number;
  isLegal: boolean;
  extraType: ExtraType | null;
  wicketType: WicketType | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  dismissedBatterId: string | null;
  /** Display label for the ball: "4", "W", "wd", "1lb", "nb+2", etc. */
  label: string;
  createdAt: string;
}

/** The realtime envelope required by the assignment for ball events. */
export interface BallSocketEvent {
  type: 'ball';
  seq: number;
  ball: BallEvent;
}

export interface SubscribedSocketEvent {
  type: 'subscribed';
  matchId: string;
  since: number;
  /** Current high-water sequence when the subscription was established. */
  highWater: number;
  degraded: boolean;
}

export interface ReplaySocketEvent {
  type: 'replay';
  matchId: string;
  /** Number of missed balls being replayed before live delivery resumes. */
  count: number;
  from: number;
  to: number;
}

export interface ErrorSocketEvent {
  type: 'error';
  code: string;
  message: string;
}

export interface PingSocketEvent {
  type: 'ping';
  ts: number;
}

export interface PongSocketEvent {
  type: 'pong';
  ts: number;
}

export type BallFeedSocketEvent =
  | BallSocketEvent
  | SubscribedSocketEvent
  | ReplaySocketEvent
  | ErrorSocketEvent
  | PingSocketEvent
  | PongSocketEvent;

/** Readiness diagnostics returned by GET /api/health/ready. */
export interface ReadinessResponse {
  status: 'ok' | 'degraded' | 'down';
  checks: {
    database: 'ok' | 'unavailable';
    redisPublisher: 'ok' | 'degraded' | 'disabled';
    redisSubscriber: 'ok' | 'degraded' | 'disabled';
    websocket: 'ok' | 'unavailable';
    simulator: 'ok' | 'paused' | 'unavailable';
  };
  realtime: {
    connectedClients: number;
    subscribedClients: number;
    degraded: boolean;
  };
}

export interface BallsResponse {
  matchId: string;
  balls: BallEvent[];
  lastSequence: number;
  hasMore: boolean;
}

// ── Simulator ────────────────────────────────────────────────────────────────

export interface SimulatorState {
  running: boolean;
  paused: boolean;
  intervalMs: number;
  lastBallAt: string | null;
  lastSequence: number;
}

export interface SimulateResponse {
  matchId: string;
  action: 'step' | 'pause' | 'resume' | 'status';
  simulator: SimulatorState;
  /** Present when the action produced a delivery (step, or resume from paused). */
  ball: BallEvent | null;
}

// ── Predictions ─────────────────────────────────────────────────────────────────────────────

export interface PredictionView {
  id: string;
  matchId: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number;
  scoredAt: string | null;
  submittedAt: string;
}

export interface PredictionsResponse {
  matchId: string;
  predictions: PredictionView[];
}

// ── Leaderboard ───────────────────────────────────────────────────────────────────────────

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictions: number;
  exactHits: number;
  adjacentHits: number;
}

export interface LeaderboardResponse {
  matchId: string;
  entries: LeaderboardEntry[];
}

// ── Chat ─────────────────────────────────────────────────────────────────────

export interface ChatMessageView {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  message: string;
  moderationStatus: ModerationStatus;
  createdAt: string;
}

export interface ChatResponse {
  messages: ChatMessageView[];
}

// ── Ask the Match ────────────────────────────────────────────────────────────

export interface AskMatchResponse {
  matchId: string;
  question: string;
  answer: string;
  grounded: boolean;
  sources: string[];
}

// ── Errors ───────────────────────────────────────────────────────────────────

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Array<{ path: string; message: string }>;
  };
}
