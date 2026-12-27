import type { Env } from '../../config/env.js';
import type { AIProvider } from './ai-provider.interface.js';
import { createAIProvider } from './ai-provider.factory.js';

/**
 * Process-wide AI provider registry. Configured once from validated env when
 * the app/server is built; tests can override it with a fake provider.
 */
let provider: AIProvider | null = null;

export function configureAI(env: Env): AIProvider | null {
  provider = createAIProvider(env);
  return provider;
}

export function getAIProvider(): AIProvider | null {
  return provider;
}

export function setAIProviderForTests(next: AIProvider | null): void {
  provider = next;
}
