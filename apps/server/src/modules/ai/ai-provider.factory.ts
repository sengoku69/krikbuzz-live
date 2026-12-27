import type { Env } from '../../config/env.js';
import { createModuleLogger } from '../../config/logger.js';
import type { AIProvider, AIProviderName } from './ai-provider.interface.js';
import { AI_PROVIDER_NAMES } from './ai-provider.interface.js';
import {
  GeminiProvider,
  OpenAICompatibleProvider,
  BedrockProvider,
} from './providers/remote.providers.js';
import { MockAIProvider } from './providers/mock.provider.js';

const log = createModuleLogger('ai');

export interface AIConfig {
  provider: AIProviderName | null;
  model: string;
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  region?: string;
  secretKey?: string;
  sessionToken?: string;
}

const DEFAULTS: Record<Exclude<AIProviderName, 'mock'>, { model: string; baseUrl: string }> = {
  gemini: {
    // gemini-2.0-flash has been shut down by Google; 2.5 Flash-Lite remains served.
    model: 'gemini-2.5-flash-lite',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  groq: { model: 'llama-3.3-70b-versatile', baseUrl: 'https://api.groq.com/openai/v1' },
  openrouter: { model: 'openai/gpt-4o-mini', baseUrl: 'https://openrouter.ai/api/v1' },
  bedrock: { model: '', baseUrl: '' },
};

/** Resolves AI provider configuration from the environment. Never throws. */
export function resolveAIConfig(env: Env): AIConfig {
  const rawProvider = env.AI_PROVIDER.trim().toLowerCase();
  const timeoutMs = env.AI_TIMEOUT_MS;
  const maxRetries = env.AI_MAX_RETRIES;

  if (!rawProvider) {
    return { provider: null, model: '', apiKey: '', baseUrl: '', timeoutMs, maxRetries };
  }
  if (!(AI_PROVIDER_NAMES as readonly string[]).includes(rawProvider)) {
    log.warn({ provider: rawProvider }, 'Unknown AI_PROVIDER — AI features disabled');
    return { provider: null, model: '', apiKey: '', baseUrl: '', timeoutMs, maxRetries };
  }
  const provider = rawProvider as AIProviderName;

  if (provider === 'mock') {
    if (env.NODE_ENV === 'production') {
      log.error('AI_PROVIDER=mock is not allowed in production — AI features disabled');
      return { provider: null, model: '', apiKey: '', baseUrl: '', timeoutMs, maxRetries };
    }
    log.warn('Mock AI provider active — development/testing only, not a real AI model');
    return {
      provider: 'mock',
      model: 'mock-rules-v1',
      apiKey: '',
      baseUrl: '',
      timeoutMs,
      maxRetries,
    };
  }

  if (provider === 'bedrock') {
    const accessKey = env.AWS_ACCESS_KEY_ID || env.AI_API_KEY;
    const secretKey = env.AWS_SECRET_ACCESS_KEY || env.AI_API_KEY_SECRET;
    const region = env.AWS_REGION || env.AI_REGION || 'us-east-1';
    if (!accessKey || !secretKey || !env.AI_MODEL) {
      log.warn('AI_PROVIDER=bedrock is missing credentials or AI_MODEL — AI features disabled');
      return { provider: null, model: '', apiKey: '', baseUrl: '', timeoutMs, maxRetries };
    }
    return {
      provider,
      model: env.AI_MODEL,
      apiKey: accessKey,
      secretKey,
      sessionToken: env.AWS_SESSION_TOKEN || undefined,
      region,
      baseUrl: '',
      timeoutMs,
      maxRetries,
    };
  }

  if (!env.AI_API_KEY) {
    log.warn({ provider }, 'AI_API_KEY is not configured — AI features disabled');
    return { provider: null, model: '', apiKey: '', baseUrl: '', timeoutMs, maxRetries };
  }
  const defaults = DEFAULTS[provider];
  return {
    provider,
    model: env.AI_MODEL || defaults.model,
    apiKey: env.AI_API_KEY,
    baseUrl: (env.AI_BASE_URL || defaults.baseUrl).replace(/\/$/, ''),
    timeoutMs,
    maxRetries,
  };
}

/** Builds the configured provider adapter, or null when AI is not configured. */
export function createAIProvider(env: Env): AIProvider | null {
  const cfg = resolveAIConfig(env);
  if (!cfg.provider) return null;
  if (cfg.provider === 'mock') return new MockAIProvider();
  if (cfg.provider === 'gemini') return new GeminiProvider(cfg);
  if (cfg.provider === 'groq' || cfg.provider === 'openrouter') {
    return new OpenAICompatibleProvider(cfg.provider, cfg);
  }
  if (cfg.provider === 'bedrock') return new BedrockProvider(cfg);
  return null;
}
