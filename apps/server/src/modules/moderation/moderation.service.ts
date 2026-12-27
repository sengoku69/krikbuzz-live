import { createModuleLogger } from '../../config/logger.js';
import { incCounter } from '../../lib/metrics.js';
import { ServiceUnavailableError } from '../../utils/errors.js';
import { getAIProvider } from '../ai/ai.registry.js';
import type { AIProvider, ModerationResult } from '../ai/ai-provider.interface.js';
import { withAIMetrics } from '../ai/ai-metrics.js';

const log = createModuleLogger('moderation');

export interface ModerationOutcome {
  approved: boolean;
  category: ModerationResult['category'];
  confidence: number;
}

/**
 * Moderates a chat message through the configured AI provider.
 *
 * Fail-closed security boundary: if no provider is configured, or the provider
 * errors / times out / returns invalid output, a 503 is thrown and the message
 * must NOT be persisted or broadcast.
 */
export async function moderateChatMessage(
  message: string,
  providerOverride?: AIProvider | null,
): Promise<ModerationOutcome> {
  const provider = providerOverride ?? getAIProvider();
  if (!provider) {
    throw new ServiceUnavailableError(
      'Chat moderation is temporarily unavailable. Please try again shortly.',
      'MODERATION_UNAVAILABLE',
    );
  }
  try {
    const result = await withAIMetrics('moderation', provider.name, () =>
      provider.moderateMessage({ message }),
    );
    if (result.decision === 'REJECT') {
      incCounter('krikbuzz_moderation_messages_total', 'Chat messages screened by moderation', {
        decision: 'REJECT',
      });
      incCounter('krikbuzz_chat_messages_rejected_total', 'Chat messages rejected by moderation');
      return { approved: false, category: result.category, confidence: result.confidence };
    }
    incCounter('krikbuzz_moderation_messages_total', 'Chat messages screened by moderation', {
      decision: 'APPROVE',
    });
    return { approved: true, category: 'SAFE', confidence: result.confidence };
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : 'unknown', provider: provider.name },
      'Moderation provider failed — failing closed',
    );
    incCounter('krikbuzz_moderation_messages_total', 'Chat messages screened by moderation', {
      decision: 'UNAVAILABLE',
    });
    throw new ServiceUnavailableError(
      'Chat moderation is temporarily unavailable. Please try again shortly.',
      'MODERATION_UNAVAILABLE',
    );
  }
}
