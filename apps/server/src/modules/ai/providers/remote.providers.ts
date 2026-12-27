import {
  AIError,
  AIInvalidResponseError,
  AIRateLimitError,
  AITimeoutError,
  AIUnavailableError,
  withAIAttempts,
} from '../ai-errors.js';
import type {
  AIProvider,
  AIProviderName,
  AskInput,
  AskResult,
  CommentaryEvidence,
  CommentaryResult,
  InningsSummaryEvidence,
  InningsSummaryResult,
  ModerationResult,
} from '../ai-provider.interface.js';
import {
  ASK_SYSTEM_PROMPT,
  COMMENTARY_SYSTEM_PROMPT,
  MODERATION_SYSTEM_PROMPT,
  SUMMARY_SYSTEM_PROMPT,
  buildAskPrompt,
  buildCommentaryPrompt,
  buildModerationPrompt,
  buildSummaryPrompt,
} from '../prompts/ai.prompts.js';
import {
  parseAskOutput,
  parseCommentaryOutput,
  parseModerationOutput,
  parseSummaryOutput,
} from '../schemas/ai.schemas.js';

export interface ProviderRuntimeConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  /** Bedrock only. */
  region?: string;
  secretKey?: string;
  sessionToken?: string;
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

function classifyHttpError(status: number, body: string): AIError {
  if (status === 429) return new AIRateLimitError();
  if (status === 401 || status === 403) {
    return new AIUnavailableError(`AI provider rejected credentials (${status})`, false);
  }
  if (status >= 500) return new AIUnavailableError(`AI provider error (${status})`, true);
  const snippet = body.slice(0, 120).replace(/\s+/g, ' ');
  return new AIError(
    'AI_REQUEST_FAILED',
    `AI provider request failed (${status}): ${snippet}`,
    false,
  );
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new AITimeoutError();
    throw new AIUnavailableError('Could not reach the AI provider', true);
  }
  const text = await response.text();
  if (!response.ok) throw classifyHttpError(response.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new AIInvalidResponseError('AI provider returned a non-JSON HTTP response');
  }
}

function runJsonJson<T>(
  cfg: ProviderRuntimeConfig,
  call: (messages: ChatMessage[], signal: AbortSignal) => Promise<string>,
  messages: ChatMessage[],
  parse: (text: string) => T,
): Promise<T> {
  return withAIAttempts(async (signal) => parse(await call(messages, signal)), {
    timeoutMs: cfg.timeoutMs,
    maxAttempts: cfg.maxRetries,
  });
}

/** Groq and OpenRouter use the OpenAI-compatible chat completions API. */
export class OpenAICompatibleProvider implements AIProvider {
  readonly name: AIProviderName;
  readonly model: string;
  private readonly cfg: ProviderRuntimeConfig;

  constructor(name: 'groq' | 'openrouter', cfg: ProviderRuntimeConfig) {
    this.name = name;
    this.model = cfg.model;
    this.cfg = cfg;
  }

  private async chat(
    messages: ChatMessage[],
    signal: AbortSignal,
    maxTokens: number,
    temperature: number,
  ): Promise<string> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.cfg.apiKey}` };
    if (this.name === 'openrouter') {
      headers['HTTP-Referer'] = 'https://krikbuzz.local';
      headers['X-Title'] = 'Krikbuzz Live';
    }
    const body = await postJson(
      `${this.cfg.baseUrl}/chat/completions`,
      headers,
      {
        model: this.cfg.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      },
      signal,
    );
    const content = (body as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]
      ?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new AIInvalidResponseError('AI provider returned an empty message');
    }
    return content;
  }

  moderateMessage({ message }: { message: string }): Promise<ModerationResult> {
    return runJsonJson(
      this.cfg,
      (m, s) => this.chat(m, s, 120, 0),
      [
        { role: 'system', content: MODERATION_SYSTEM_PROMPT },
        { role: 'user', content: buildModerationPrompt(message) },
      ],
      parseModerationOutput,
    );
  }

  generateCommentary(input: CommentaryEvidence): Promise<CommentaryResult> {
    return runJsonJson(
      this.cfg,
      (m, s) => this.chat(m, s, 160, 0.7),
      [
        { role: 'system', content: COMMENTARY_SYSTEM_PROMPT },
        { role: 'user', content: buildCommentaryPrompt(input) },
      ],
      parseCommentaryOutput,
    );
  }

  answerMatchQuestion(input: AskInput): Promise<AskResult> {
    return runJsonJson(
      this.cfg,
      (m, s) => this.chat(m, s, 320, 0.2),
      [
        { role: 'system', content: ASK_SYSTEM_PROMPT },
        { role: 'user', content: buildAskPrompt(input) },
      ],
      parseAskOutput,
    );
  }

  generateInningsSummary(input: InningsSummaryEvidence): Promise<InningsSummaryResult> {
    return runJsonJson(
      this.cfg,
      (m, s) => this.chat(m, s, 400, 0.3),
      [
        { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
        { role: 'user', content: buildSummaryPrompt(input) },
      ],
      parseSummaryOutput,
    );
  }
}

/** Google Gemini (Generative Language API). */
export class GeminiProvider implements AIProvider {
  readonly name = 'gemini' as const;
  readonly model: string;
  private readonly cfg: ProviderRuntimeConfig;

  constructor(cfg: ProviderRuntimeConfig) {
    this.model = cfg.model;
    this.cfg = cfg;
  }

  private async generate(
    system: string,
    user: string,
    signal: AbortSignal,
    maxTokens: number,
    temperature: number,
  ): Promise<string> {
    const url = `${this.cfg.baseUrl}/models/${encodeURIComponent(this.cfg.model)}:generateContent?key=${encodeURIComponent(this.cfg.apiKey)}`;
    const body = await postJson(
      url,
      {},
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          responseMimeType: 'application/json',
        },
      },
      signal,
    );
    const text = (
      body as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }
    )?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('');
    if (!text || !text.trim())
      throw new AIInvalidResponseError('Gemini returned an empty response');
    return text;
  }

  moderateMessage({ message }: { message: string }): Promise<ModerationResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.generate(MODERATION_SYSTEM_PROMPT, buildModerationPrompt(message), s, 120, 0),
      [],
      parseModerationOutput,
    );
  }

  generateCommentary(input: CommentaryEvidence): Promise<CommentaryResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.generate(COMMENTARY_SYSTEM_PROMPT, buildCommentaryPrompt(input), s, 160, 0.7),
      [],
      parseCommentaryOutput,
    );
  }

  answerMatchQuestion(input: AskInput): Promise<AskResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.generate(ASK_SYSTEM_PROMPT, buildAskPrompt(input), s, 320, 0.2),
      [],
      parseAskOutput,
    );
  }

  generateInningsSummary(input: InningsSummaryEvidence): Promise<InningsSummaryResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.generate(SUMMARY_SYSTEM_PROMPT, buildSummaryPrompt(input), s, 400, 0.3),
      [],
      parseSummaryOutput,
    );
  }
}

// ── Amazon Bedrock (Converse API, SigV4-signed) ─────────────────────────────

import { createHash, createHmac } from 'node:crypto';

function sha256Hex(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** AWS Signature Version 4 signing for the Bedrock `converse` endpoint. */
export function signBedrockRequest(options: {
  host: string;
  path: string;
  body: string;
  region: string;
  accessKey: string;
  secretKey: string;
  sessionToken?: string;
  now?: Date;
}): Record<string, string> {
  const now = options.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const contentType = 'application/json';
  const headers: Record<string, string> = {
    'content-type': contentType,
    host: options.host,
    'x-amz-date': amzDate,
  };
  if (options.sessionToken) headers['x-amz-security-token'] = options.sessionToken;

  const sortedKeys = Object.keys(headers).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    'POST',
    options.path,
    '',
    canonicalHeaders,
    signedHeaders,
    sha256Hex(options.body),
  ].join('\n');
  const credentialScope = `${dateStamp}/${options.region}/bedrock/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(`AWS4${options.secretKey}`, dateStamp);
  const kRegion = hmac(kDate, options.region);
  const kService = hmac(kRegion, 'bedrock');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmac(kSigning, stringToSign).toString('hex');

  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${options.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export class BedrockProvider implements AIProvider {
  readonly name = 'bedrock' as const;
  readonly model: string;
  private readonly cfg: ProviderRuntimeConfig;

  constructor(cfg: ProviderRuntimeConfig) {
    this.model = cfg.model;
    this.cfg = cfg;
  }

  private async converse(
    system: string,
    user: string,
    signal: AbortSignal,
    maxTokens: number,
    temperature: number,
  ): Promise<string> {
    const region = this.cfg.region ?? 'us-east-1';
    const host = `bedrock-runtime.${region}.amazonaws.com`;
    const path = `/model/${encodeURIComponent(this.cfg.model)}/converse`;
    const body = JSON.stringify({
      system: [{ text: system }],
      messages: [{ role: 'user', content: [{ text: user }] }],
      inferenceConfig: { maxTokens, temperature },
    });
    const headers = signBedrockRequest({
      host,
      path,
      body,
      region,
      accessKey: this.cfg.apiKey,
      secretKey: this.cfg.secretKey ?? '',
      sessionToken: this.cfg.sessionToken,
    });
    let response: Response;
    try {
      response = await fetch(`https://${host}${path}`, {
        method: 'POST',
        headers,
        body,
        signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw new AITimeoutError();
      throw new AIUnavailableError('Could not reach Amazon Bedrock', true);
    }
    const text = await response.text();
    if (!response.ok) throw classifyHttpError(response.status, text);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AIInvalidResponseError('Bedrock returned a non-JSON HTTP response');
    }
    const content = (
      parsed as {
        output?: { message?: { content?: Array<{ text?: string }> } };
      }
    )?.output?.message?.content
      ?.map((c) => c.text ?? '')
      .join('');
    if (!content || !content.trim())
      throw new AIInvalidResponseError('Bedrock returned an empty response');
    return content;
  }

  moderateMessage({ message }: { message: string }): Promise<ModerationResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.converse(MODERATION_SYSTEM_PROMPT, buildModerationPrompt(message), s, 120, 0),
      [],
      parseModerationOutput,
    );
  }

  generateCommentary(input: CommentaryEvidence): Promise<CommentaryResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.converse(COMMENTARY_SYSTEM_PROMPT, buildCommentaryPrompt(input), s, 160, 0.7),
      [],
      parseCommentaryOutput,
    );
  }

  answerMatchQuestion(input: AskInput): Promise<AskResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.converse(ASK_SYSTEM_PROMPT, buildAskPrompt(input), s, 320, 0.2),
      [],
      parseAskOutput,
    );
  }

  generateInningsSummary(input: InningsSummaryEvidence): Promise<InningsSummaryResult> {
    return runJsonJson(
      this.cfg,
      (_m, s) => this.converse(SUMMARY_SYSTEM_PROMPT, buildSummaryPrompt(input), s, 400, 0.3),
      [],
      parseSummaryOutput,
    );
  }
}
