import type {
  ExtraType,
  InningsStatus,
  MatchStatus,
  PredictionStatus,
  Role,
  WicketType,
} from '../constants/enums.js';
import type { WirePredictionBucket } from '../constants/predictions.js';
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

/** Realtime chat event: only ever emitted for persisted, approved messages. */
export interface ChatSocketEvent {
  type: 'chat';
  message: ChatMessageView;
}

/** Realtime AI commentary event, published after the commentary row commits. */
export interface CommentarySocketEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
}

/** Realtime event for a newly generated AI innings summary (published after commit). */
export interface InningsSummarySocketEvent {
  type: 'summary';
  matchId: string;
  summary: InningsSummaryView;
}

export type BallFeedSocketEvent =
  | BallSocketEvent
  | SubscribedSocketEvent
  | ReplaySocketEvent
  | ChatSocketEvent
  | CommentarySocketEvent
  | InningsSummarySocketEvent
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
    /** Background workers running in this process (informational, never degrades readiness). */
    commentaryWorker?: 'ok' | 'disabled';
    summaryWorker?: 'ok' | 'disabled';
    notificationWorker?: 'ok' | 'disabled';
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

// ── Predictions ──────────────────────────────────────────────────────────────

export interface PredictionView {
  id: string;
  matchId: string;
  userId: string;
  inningsId: string | null;
  cycleNumber: number | null;
  /** Innings number the prediction targets (1 or 2). */
  innings: number;
  /** Target over number (1-based). */
  over: number;
  /** Aliases kept for DTO compatibility. */
  inningsNumber: number;
  overNumber: number;
  bucket: WirePredictionBucket;
  status: PredictionStatus;
  points: number;
  /** Actual runs scored in the target over (null until scored). */
  actualRuns: number | null;
  /** Actual bucket for the target over (null until scored). */
  actualBucket: WirePredictionBucket | null;
  submittedAt: string;
  scoredAt: string | null;
}

export interface PredictionStats {
  /** All submitted predictions (pending + scored). */
  totalPredictions: number;
  scoredPredictions: number;
  pendingPredictions: number;
  exactPredictions: number;
  adjacentPredictions: number;
  incorrectPredictions: number;
  totalPoints: number;
  /** Exact / scored × 100 (one decimal). 0 when nothing is scored yet. */
  accuracy: number;
}

export type PredictionWindowStatus =
  'OPEN' | 'NOT_STARTED' | 'INNINGS_COMPLETE' | 'NO_ACTIVE_INNINGS';

export interface PredictionWindowState {
  open: boolean;
  status: PredictionWindowStatus;
  reason: string | null;
}

export interface PredictionTarget {
  inningsId: string;
  inningsNumber: number;
  cycleNumber: number;
  /** Next over that has not yet started (1-based). */
  nextOver: number;
  /** Latest over with at least one delivery (0 before the first ball). */
  currentOver: number;
  score: number;
  wickets: number;
  legalBalls: number;
}

export interface PredictionStateResponse {
  matchId: string;
  matchStatus: MatchStatus;
  window: PredictionWindowState;
  target: PredictionTarget | null;
  predictions: PredictionView[];
  stats: PredictionStats;
}

export interface SubmitPredictionResponse {
  prediction: PredictionView;
}

// ── Leaderboard ──────────────────────────────────────────────────────────────

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactPredictions: number;
  adjacentPredictions: number;
  totalPredictions: number;
}

export interface LeaderboardResponse {
  matchId: string;
  leaderboard: LeaderboardEntry[];
  generatedAt: string;
}

// ── Chat ─────────────────────────────────────────────────────────────────────

/** Public chat message view (approved messages only; no private user data). */
export interface ChatMessageView {
  id: string;
  matchId: string;
  user: { id: string; name: string };
  message: string;
  createdAt: string;
}

export interface ChatResponse {
  matchId: string;
  messages: ChatMessageView[];
  /** Cursor to pass as `?before=` for the next (older) page, or null. */
  nextCursor: string | null;
  hasMore: boolean;
}

/** Commentary line for a delivery. */
export interface CommentaryView {
  id: string;
  matchId: string;
  seq: number;
  commentary: string;
  provider: string;
  createdAt: string;
}

export interface CommentaryHistoryResponse {
  matchId: string;
  commentary: CommentaryView[];
  /** Deliveries whose commentary generation exhausted retries (never shown as commentary). */
  failedSequences?: number[];
}

// ── AI innings summaries (Phase 7) ──────────────────────────────────────────

export type InningsSummaryStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

/** AI-generated summary for one completed innings. Stats stay separate and verified. */
export interface InningsSummaryView {
  id: string;
  matchId: string;
  inningsId: string;
  cycleNumber: number;
  inningsNumber: number;
  status: InningsSummaryStatus;
  /** Generated narrative (null unless COMPLETED). Always AI-generated, never raw stats. */
  summary: string | null;
  provider: string | null;
  model: string | null;
  generatedAt: string | null;
  createdAt: string;
}

export interface InningsSummariesResponse {
  matchId: string;
  cycleNumber: number;
  summaries: InningsSummaryView[];
  /** False when no AI provider is configured (pending jobs cannot be generated). */
  aiConfigured: boolean;
}

// ── Profile & push notifications (Phase 7) ──────────────────────────────────

export interface NotificationPreferences {
  /** Master switch: false pauses every push for this fan. */
  enabled: boolean;
  wickets: boolean;
  boundaries: boolean;
  overCompleted: boolean;
  matchCompleted: boolean;
  predictions: boolean;
  /** AI-generated innings summaries for completed innings. */
  summaries: boolean;
}

export interface PushConfigResponse {
  /** True when the server has VAPID keys configured and can deliver push messages. */
  enabled: boolean;
  /** Application server public key (safe for browsers), or null when disabled. */
  publicKey: string | null;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface ProfileStats {
  predictions: number;
  points: number;
  exactPredictions: number;
  chatMessages: number;
  joinedAt: string;
}

export interface ProfileResponse {
  user: PublicUser;
  stats: ProfileStats;
  preferences: NotificationPreferences;
  push: {
    configured: boolean;
    subscriptions: number;
  };
}

export interface UpdateProfileResponse {
  user: PublicUser;
  /** Fresh token carrying the updated name (also set as the session cookie). */
  token: string;
}

// ── Ask the Match ────────────────────────────────────────────────────────────

export interface AskHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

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
    retryAfterSeconds?: number;
  };
}
