/** AI provider error taxonomy. `retryable` drives retry/backoff decisions. */
export class AIError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.retryable = retryable;
  }
}

export class AIUnavailableError extends AIError {
  constructor(message = 'AI provider is currently unavailable', retryable = false) {
    super('AI_UNAVAILABLE', message, retryable);
  }
}

export class AIInvalidResponseError extends AIError {
  constructor(message = 'AI provider returned an invalid response') {
    super('AI_INVALID_RESPONSE', message, true);
  }
}

export class AITimeoutError extends AIError {
  constructor(message = 'AI provider request timed out') {
    super('AI_TIMEOUT', message, true);
  }
}

export class AIRateLimitError extends AIError {
  constructor(message = 'AI provider rate limit reached') {
    super('AI_RATE_LIMITED', message, true);
  }
}

/** Runs a provider call with a per-attempt timeout and bounded retries. */
export async function withAIAttempts<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs: number; maxAttempts: number },
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      return await fn(controller.signal);
    } catch (err) {
      lastError = err instanceof AIError ? err : new AIUnavailableError('AI request failed', true);
      if (err instanceof AIError && !err.retryable) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = new AITimeoutError();
      }
      if (attempt < options.maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof AIError
    ? lastError
    : new AIUnavailableError('AI request failed', true);
}
