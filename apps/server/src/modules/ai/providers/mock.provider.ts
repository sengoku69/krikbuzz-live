import type {
  AIProvider,
  AskInput,
  AskResult,
  CommentaryEvidence,
  CommentaryResult,
  InningsSummaryEvidence,
  InningsSummaryResult,
  MatchEvidence,
  ModerationResult,
} from '../ai-provider.interface.js';
import { INSUFFICIENT_DATA_ANSWER } from '../schemas/ai.schemas.js';

/**
 * Deterministic, rule-based AI provider for automated tests and local
 * development only (never used in production — the factory rejects it when
 * NODE_ENV=production). It never pretends real model output in production.
 */
const ABUSE_PATTERNS: Array<{ category: ModerationResult['category']; pattern: RegExp }> = [
  {
    category: 'THREAT',
    pattern: /\b(i will kill|kill you|hurt you|stab you|beat you up|find you and)\b/i,
  },
  { category: 'HATE_SPEECH', pattern: /\b(go back to|you people don't belong|inferior race)\b/i },
  {
    category: 'HARASSMENT',
    pattern:
      /\b(idiot|stupid|moron|loser|bastard|asshole|shut up|hate you|you are trash|ugly|slur)\b/i,
  },
];

export class MockAIProvider implements AIProvider {
  readonly name = 'mock' as const;
  readonly model = 'mock-rules-v1';

  async moderateMessage({ message }: { message: string }): Promise<ModerationResult> {
    for (const rule of ABUSE_PATTERNS) {
      if (rule.pattern.test(message)) {
        return { decision: 'REJECT', category: rule.category, confidence: 0.99 };
      }
    }
    return { decision: 'APPROVE', category: 'SAFE', confidence: 0.99 };
  }

  async generateCommentary(input: CommentaryEvidence): Promise<CommentaryResult> {
    const { delivery, striker, bowler } = input;
    const batter = striker ?? 'the batter';
    const bowlerName = bowler ?? 'the bowler';
    if (delivery.wicketType) {
      const dismissal = delivery.wicketType.toLowerCase().replace(/_/g, ' ');
      return {
        commentary: `Wicket! ${bowlerName} gets ${delivery.dismissedBatter ?? batter} out (${dismissal}).`,
      };
    }
    if (delivery.extraType === 'WIDE') {
      return {
        commentary:
          delivery.extras > 1
            ? `Wide! ${bowlerName} strays, ${delivery.extras} runs added to the total.`
            : `Wide called against ${bowlerName}.`,
      };
    }
    if (delivery.extraType === 'NO_BALL') {
      return {
        commentary: `No-ball! ${bowlerName} oversteps${delivery.battingRuns ? `, ${batter} takes ${delivery.battingRuns}` : ''}.`,
      };
    }
    if (delivery.extraType === 'BYE' || delivery.extraType === 'LEG_BYE') {
      return {
        commentary: `${delivery.extras} ${delivery.extraType === 'BYE' ? 'bye' : 'leg bye'}${delivery.extras > 1 ? 's' : ''} taken.`,
      };
    }
    if (delivery.battingRuns === 4) {
      return { commentary: `Four! ${batter} finds the gap off ${bowlerName}.` };
    }
    if (delivery.battingRuns === 6) {
      return { commentary: `Six! ${batter} launches ${bowlerName} over the ropes.` };
    }
    if (delivery.battingRuns === 0) {
      return { commentary: `Dot ball. ${bowlerName} keeps ${batter} quiet.` };
    }
    return {
      commentary: `${batter} takes ${delivery.battingRuns} ${delivery.battingRuns === 1 ? 'run' : 'runs'} off ${bowlerName}.`,
    };
  }

  async answerMatchQuestion(input: AskInput): Promise<AskResult> {
    return answerFromEvidence(input.question, input.evidence);
  }

  async generateInningsSummary(input: InningsSummaryEvidence): Promise<InningsSummaryResult> {
    return { summary: summarizeFromEvidence(input) };
  }
}

/**
 * Deterministic, evidence-only innings narrative used by the mock provider.
 * Every clause is derived from a field in the evidence object.
 */
export function summarizeFromEvidence(e: InningsSummaryEvidence): string {
  const parts: string[] = [];
  parts.push(
    `${e.battingTeam} ${e.ending.toLowerCase()} on ${e.totalRuns}/${e.wickets} in ${e.overs} overs against ${e.bowlingTeam} (run rate ${e.runRate.toFixed(2)}).`,
  );
  const scorer = e.topBatters[0];
  if (scorer) {
    parts.push(
      `${scorer.name} top-scored with ${scorer.runs} from ${scorer.balls} balls${scorer.out ? '' : ' (not out)'}.`,
    );
  }
  const bowler = e.topBowlers[0];
  if (bowler && bowler.wickets > 0) {
    parts.push(
      `${bowler.name} was the pick of the bowlers with ${bowler.wickets}/${bowler.runsConceded} from ${bowler.overs} overs.`,
    );
  } else if (bowler) {
    parts.push(
      `${bowler.name} led the bowling with ${bowler.runsConceded} runs conceded from ${bowler.overs} overs.`,
    );
  }
  if (e.boundaryRuns.runs > 0) {
    parts.push(
      `The innings included ${e.boundaryRuns.fours} fours and ${e.boundaryRuns.sixes} sixes (${e.boundaryRuns.runs} boundary runs).`,
    );
  }
  if (e.bestOver && e.bestOver.runs > 0) {
    parts.push(
      `The best over was over ${e.bestOver.over}, which went for ${e.bestOver.runs} runs.`,
    );
  }
  if (e.firstInnings) {
    parts.push(
      `${e.firstInnings.team} had earlier made ${e.firstInnings.runs}/${e.firstInnings.wickets} (${e.firstInnings.overs} overs).`,
    );
  }
  return parts.join(' ');
}

const INSUFFICIENT = (): AskResult => ({
  answer: INSUFFICIENT_DATA_ANSWER,
  grounded: false,
  sources: [],
});

/** Deterministic evidence interpreter used by the mock provider. */
export function answerFromEvidence(question: string, evidence: MatchEvidence): AskResult {
  const q = question.toLowerCase();
  const ci = evidence.currentInnings;

  const namedBatter = evidence.batters.find(
    (b) =>
      q.includes(b.name.toLowerCase().split(' ')[0]!.toLowerCase()) &&
      b.name.length > 2 &&
      q.includes(b.name.toLowerCase()),
  );
  const namedBowler = evidence.bowlers.find((b) => q.includes(b.name.toLowerCase()));
  if (namedBatter) {
    return {
      answer: `${namedBatter.name} has ${namedBatter.runs} runs from ${namedBatter.balls} balls in this innings.`,
      grounded: true,
      sources: ['batters'],
    };
  }
  if (namedBowler) {
    return {
      answer: `${namedBowler.name} has ${namedBowler.wickets} ${namedBowler.wickets === 1 ? 'wicket' : 'wickets'} for ${namedBowler.runsConceded} runs from ${namedBowler.overs} overs.`,
      grounded: true,
      sources: ['bowlers'],
    };
  }

  if (/(required|need|needed|to win|target|chase)/.test(q)) {
    if (!evidence.chase) {
      return { answer: 'There is no active chase right now.', grounded: true, sources: ['chase'] };
    }
    return {
      answer: `${ci?.battingTeam ?? 'The batting side'} need ${evidence.chase.runsRequired} runs from ${evidence.chase.ballsRemaining} balls (target ${evidence.chase.target}).`,
      grounded: true,
      sources: ['chase'],
    };
  }
  if (/(run rate|rrr|crr)/.test(q)) {
    if (!ci) return INSUFFICIENT();
    if (/required|rrr/.test(q) && evidence.chase?.requiredRunRate != null) {
      return {
        answer: `The required run rate is ${evidence.chase.requiredRunRate.toFixed(2)} runs per over.`,
        grounded: true,
        sources: ['chase'],
      };
    }
    return {
      answer: `The current run rate is ${ci.runRate.toFixed(2)} runs per over.`,
      grounded: true,
      sources: ['currentInnings'],
    };
  }
  if (/(top scorer|highest scorer|most runs|leading run)/.test(q)) {
    if (!evidence.topScorer) return INSUFFICIENT();
    return {
      answer: `${evidence.topScorer.name} is the top scorer with ${evidence.topScorer.runs} runs from ${evidence.topScorer.balls} balls.`,
      grounded: true,
      sources: ['batters'],
    };
  }
  if (/(most wickets|leading wicket|top bowler|best bowler)/.test(q)) {
    if (!evidence.topBowler) return INSUFFICIENT();
    return {
      answer: `${evidence.topBowler.name} leads the bowling with ${evidence.topBowler.wickets} ${evidence.topBowler.wickets === 1 ? 'wicket' : 'wickets'} for ${evidence.topBowler.runsConceded} runs.`,
      grounded: true,
      sources: ['bowlers'],
    };
  }
  if (/(last over|previous over|last six balls)/.test(q)) {
    if (!evidence.lastOver) return INSUFFICIENT();
    return {
      answer: `Over ${evidence.lastOver.overNumber} brought ${evidence.lastOver.runs} runs and ${evidence.lastOver.wickets} ${evidence.lastOver.wickets === 1 ? 'wicket' : 'wickets'} (${evidence.lastOver.deliveries.join(', ')}).`,
      grounded: true,
      sources: ['lastOver'],
    };
  }
  if (/partnership/.test(q)) {
    if (!evidence.partnership) return INSUFFICIENT();
    return {
      answer: `The current partnership is ${evidence.partnership.runs} runs from ${evidence.partnership.balls} balls (${evidence.partnership.batters.join(' and ')}).`,
      grounded: true,
      sources: ['partnership'],
    };
  }
  if (/fall of wickets|wickets fell|dismissals/.test(q)) {
    if (evidence.fallOfWickets.length === 0) return INSUFFICIENT();
    const list = evidence.fallOfWickets
      .map((w) => `${w.runs}/${w.wicket} (${w.batter}, ${w.over})`)
      .join('; ');
    return { answer: `Fall of wickets: ${list}.`, grounded: true, sources: ['fallOfWickets'] };
  }
  if (/how many wickets|wickets/.test(q)) {
    if (!ci) return INSUFFICIENT();
    return {
      answer: `${ci.bowlingTeam} have taken ${ci.wickets} ${ci.wickets === 1 ? 'wicket' : 'wickets'}; ${ci.battingTeam} are ${ci.runs}/${ci.wickets} after ${ci.overs} overs.`,
      grounded: true,
      sources: ['currentInnings'],
    };
  }
  if (/(overs|how many balls)/.test(q)) {
    if (!ci) return INSUFFICIENT();
    return {
      answer: `${ci.battingTeam} have batted ${ci.overs} overs (${ci.legalBalls} legal balls).`,
      grounded: true,
      sources: ['currentInnings'],
    };
  }
  if (/(score|how many runs|runs scored|total)/.test(q)) {
    if (!ci) return INSUFFICIENT();
    return {
      answer: `${ci.battingTeam} are ${ci.runs}/${ci.wickets} after ${ci.overs} overs.`,
      grounded: true,
      sources: ['currentInnings'],
    };
  }
  return INSUFFICIENT();
}
