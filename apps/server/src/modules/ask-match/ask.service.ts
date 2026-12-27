import {
  ASK_RATE_LIMIT_MAX_QUESTIONS,
  ASK_RATE_LIMIT_WINDOW_SECONDS,
  type AskMatchResponse,
} from '@krikbuzz/shared';
import type { AskHistoryItem } from '../ai/ai-provider.interface.js';
import { getPrisma } from '../../lib/prisma.js';
import { consumeRateLimit } from '../../lib/redis-commands.js';
import { RateLimitedError, ServiceUnavailableError } from '../../utils/errors.js';
import { getAIProvider } from '../ai/ai.registry.js';
import { withAIMetrics } from '../ai/ai-metrics.js';
import { isInsufficientAnswer, INSUFFICIENT_DATA_ANSWER } from '../ai/schemas/ai.schemas.js';
import { buildMatchEvidence, EVIDENCE_SOURCES } from './match-evidence.service.js';

const VALID_SOURCES = new Set<string>(EVIDENCE_SOURCES);

/**
 * Ask the Match: database-grounded question answering.
 * The AI only receives the structured evidence object and the question; its
 * answer is validated and sources are restricted to real evidence sections.
 * Insufficient-data answers are always reported as `grounded: false`.
 */
export async function askMatch(
  userId: string,
  matchId: string,
  input: { question: string; history?: AskHistoryItem[] },
): Promise<AskMatchResponse> {
  const rate = await consumeRateLimit(
    `krikbuzz:ask:rate:${userId}`,
    ASK_RATE_LIMIT_MAX_QUESTIONS,
    ASK_RATE_LIMIT_WINDOW_SECONDS * 1000,
  );
  if (!rate.allowed) {
    throw new RateLimitedError(
      'AI_RATE_LIMITED',
      'You are asking questions too quickly. Please try again shortly.',
      rate.retryAfterSeconds,
    );
  }

  const evidence = await buildMatchEvidence(getPrisma(), matchId);
  const provider = getAIProvider();
  if (!provider) {
    throw new ServiceUnavailableError(
      'Ask the Match is not available right now. The AI provider is not configured.',
      'AI_UNAVAILABLE',
    );
  }

  let result;
  try {
    result = await withAIMetrics('ask', provider.name, () =>
      provider.answerMatchQuestion({
        question: input.question,
        evidence,
        history: input.history,
      }),
    );
  } catch {
    throw new ServiceUnavailableError(
      'The AI assistant is temporarily unavailable. Please try again shortly.',
      'AI_UNAVAILABLE',
    );
  }

  const answer = result.answer.trim() || INSUFFICIENT_DATA_ANSWER;
  const grounded = result.grounded && !isInsufficientAnswer(answer);
  const sources = grounded
    ? [...new Set(result.sources.filter((s) => VALID_SOURCES.has(s)))].slice(0, 6)
    : [];

  return {
    matchId,
    question: input.question,
    answer,
    grounded,
    sources,
  };
}
