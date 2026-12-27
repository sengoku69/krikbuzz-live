export const AI_PROVIDER_NAMES = ['gemini', 'groq', 'openrouter', 'bedrock', 'mock'] as const;
export type AIProviderName = (typeof AI_PROVIDER_NAMES)[number];

export const MODERATION_CATEGORIES = [
  'SAFE',
  'ABUSIVE',
  'HARASSMENT',
  'HATE_SPEECH',
  'THREAT',
  'SEXUAL_HARASSMENT',
  'TARGETED_ABUSE',
  'OTHER_PROHIBITED',
] as const;
export type ModerationCategory = (typeof MODERATION_CATEGORIES)[number];

export interface ModerationResult {
  decision: 'APPROVE' | 'REJECT';
  category: ModerationCategory;
  confidence: number;
}

/** Structured, verified evidence passed to the commentary generator. */
export interface CommentaryEvidence {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
  delivery: {
    kind: string;
    label: string;
    description: string;
    battingRuns: number;
    extras: number;
    totalRuns: number;
    isLegal: boolean;
    extraType: string | null;
    wicketType: string | null;
    dismissedBatter: string | null;
    overNumber: number;
    deliveryNumber: number;
  };
  scoreAfterDelivery: { runs: number; wickets: number; legalBalls: number; overs: string };
  previousDeliveries: string[];
}

export interface CommentaryResult {
  commentary: string;
}

export interface EvidenceBatter {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
}

export interface EvidenceBowler {
  name: string;
  overs: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  economy: number;
}

/** Structured, database-derived match evidence for Ask the Match. */
export interface MatchEvidence {
  match: {
    id: string;
    title: string;
    status: string;
    venue: string | null;
    cycleNumber: number;
    result: string | null;
  };
  currentInnings: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    status: string;
  } | null;
  innings: Array<{
    inningsNumber: number;
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    status: string;
  }>;
  chase: {
    target: number;
    runsRequired: number;
    ballsRemaining: number;
    requiredRunRate: number | null;
  } | null;
  topScorer: EvidenceBatter | null;
  batters: EvidenceBatter[];
  topBowler: EvidenceBowler | null;
  bowlers: EvidenceBowler[];
  lastOver: {
    overNumber: number;
    runs: number;
    wickets: number;
    deliveries: string[];
  } | null;
  recentDeliveries: Array<{
    seq: number;
    over: string;
    label: string;
    description: string;
    runs: number;
  }>;
  fallOfWickets: Array<{ wicket: number; runs: number; over: string; batter: string }>;
  partnership: { runs: number; balls: number; batters: string[] } | null;
}

export interface AskHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskInput {
  question: string;
  evidence: MatchEvidence;
  history?: AskHistoryItem[];
}

export interface AskResult {
  answer: string;
  grounded: boolean;
  sources: string[];
}

/**
 * Structured, database-derived evidence for an AI innings summary. Every
 * figure here is computed from persisted Innings/Ball rows; the model may
 * only narrate these facts and must not invent anything else.
 */
export interface InningsSummaryEvidence {
  matchId: string;
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  /** Target the chasing side was set (2nd innings only), from the 1st innings total. */
  target: number | null;
  /** How the innings ended, derived from persisted state (e.g. "All out", "Target reached", "Overs completed"). */
  ending: string;
  /** Team that batted first and their total (2nd innings only). */
  firstInnings: { team: string; runs: number; wickets: number; overs: string } | null;
  topBatters: EvidenceBatter[];
  topBowlers: EvidenceBowler[];
  boundaryRuns: { fours: number; sixes: number; runs: number; sharePercent: number };
  fallOfWickets: Array<{ wicket: number; runs: number; over: string; batter: string }>;
  overProgression: Array<{
    over: number;
    runs: number;
    cumulativeRuns: number;
    cumulativeWickets: number;
  }>;
  /** Highest-scoring over in this innings. */
  bestOver: { over: number; runs: number } | null;
  topPartnership: { runs: number; balls: number; batters: string[] } | null;
  dotBalls: number;
}

export interface InningsSummaryResult {
  summary: string;
}

/**
 * Provider-independent AI adapter. Implementations send structured prompts to
 * a model and return strictly validated results; failures throw `AIError`
 * subclasses so callers can apply fail-closed / retry policies.
 */
export interface AIProvider {
  readonly name: AIProviderName;
  readonly model: string;
  moderateMessage(input: { message: string }): Promise<ModerationResult>;
  generateCommentary(input: CommentaryEvidence): Promise<CommentaryResult>;
  answerMatchQuestion(input: AskInput): Promise<AskResult>;
  /** Optional: providers that can narrate a completed innings from verified evidence. */
  generateInningsSummary?(input: InningsSummaryEvidence): Promise<InningsSummaryResult>;
}
