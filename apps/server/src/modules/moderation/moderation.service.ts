import { createModuleLogger } from '../../config/logger.js';
import { ServiceUnavailableError } from '../../utils/errors.js';
import { getAIProvider } from '../ai/ai.registry.js';
import type { AIProvider, ModerationResult } from '../ai/ai-provider.interface.js';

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
    const result = await provider.moderateMessage({ message });
    if (result.decision === 'REJECT') {
      return { approved: false, category: result.category, confidence: result.confidence };
    }
    return { approved: true, category: 'SAFE', confidence: result.confidence };
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : 'unknown', provider: provider.name },
      'Moderation provider failed — failing closed',
    );
    throw new ServiceUnavailableError(
      'Chat moderation is temporarily unavailable. Please try again shortly.',
      'MODERATION_UNAVAILABLE',
    );
  }
}
