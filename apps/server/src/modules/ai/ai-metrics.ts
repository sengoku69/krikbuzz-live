import { incCounter, observeSeconds } from '../../lib/metrics.js';

export type AIOperation = 'moderation' | 'commentary' | 'ask' | 'summary';

/**
 * Wraps an AI provider call with latency and outcome metrics. Errors are
 * counted and rethrown unchanged so callers keep their fail-closed / retry
 * behaviour.
 */
export async function withAIMetrics<T>(
  operation: AIOperation,
  provider: string,
  fn: () => Promise<T>,
): Promise<T> {
  const startedAt = process.hrtime.bigint();
  try {
    const result = await fn();
    observeSeconds(
      'krikbuzz_ai_request_duration_seconds',
      'AI provider call latency',
      Number(process.hrtime.bigint() - startedAt) / 1e9,
      { operation, provider },
    );
    incCounter('krikbuzz_ai_requests_total', 'AI provider calls by outcome', {
      operation,
      provider,
      outcome: 'ok',
    });
    return result;
  } catch (err) {
    observeSeconds(
      'krikbuzz_ai_request_duration_seconds',
      'AI provider call latency',
      Number(process.hrtime.bigint() - startedAt) / 1e9,
      { operation, provider },
    );
    incCounter('krikbuzz_ai_requests_total', 'AI provider calls by outcome', {
      operation,
      provider,
      outcome: 'error',
    });
    incCounter('krikbuzz_ai_provider_failures_total', 'AI provider call failures', {
      operation,
      provider,
    });
    throw err;
  }
}
