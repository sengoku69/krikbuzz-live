import { z } from 'zod';
import {
  MODERATION_CATEGORIES,
  type ModerationCategory,
  type ModerationResult,
  type CommentaryResult,
  type AskResult,
} from '../ai-provider.interface.js';
import { AIInvalidResponseError } from '../ai-errors.js';

/** Extracts a JSON object from model text (tolerates ```json fences / surrounding prose). */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Fall back to the outermost {...} block.
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new AIInvalidResponseError('AI provider returned non-JSON output');
  }
}

const moderationSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  category: z.enum(MODERATION_CATEGORIES),
  confidence: z.number().min(0).max(1),
});

export function parseModerationOutput(text: string): ModerationResult {
  const parsed = moderationSchema.safeParse(extractJsonObject(text));
  if (!parsed.success) {
    throw new AIInvalidResponseError('Moderation output failed validation');
  }
  const { decision, confidence } = parsed.data;
  let category: ModerationCategory = parsed.data.category;
  if (decision === 'APPROVE') category = 'SAFE';
  else if (category === 'SAFE') category = 'OTHER_PROHIBITED';
  return { decision, category, confidence };
}

const commentarySchema = z.object({
  commentary: z.string().trim().min(1).max(400),
});

export function parseCommentaryOutput(text: string): CommentaryResult {
  const parsed = commentarySchema.safeParse(extractJsonObject(text));
  if (!parsed.success) {
    throw new AIInvalidResponseError('Commentary output failed validation');
  }
  // Collapse whitespace/newlines and trim surrounding quotes.
  const cleaned = parsed.data.commentary
    .replace(/\s+/g, ' ')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (cleaned.length < 2 || cleaned.length > 300) {
    throw new AIInvalidResponseError('Commentary output length is out of bounds');
  }
  return { commentary: cleaned };
}

const askSchema = z.object({
  answer: z.string().trim().min(1).max(1200),
  grounded: z.boolean(),
  sources: z.array(z.string().max(60)).max(10).default([]),
});

export function parseAskOutput(text: string): AskResult {
  const parsed = askSchema.safeParse(extractJsonObject(text));
  if (!parsed.success) {
    throw new AIInvalidResponseError('Ask the Match output failed validation');
  }
  const answer = parsed.data.answer.replace(/\s+/g, ' ').trim().slice(0, 1000);
  const grounded = parsed.data.grounded && !isInsufficientAnswer(answer);
  return {
    answer,
    grounded,
    sources: grounded ? [...new Set(parsed.data.sources)].slice(0, 6) : [],
  };
}

/** Exact sentence the assistant must use when the stored data cannot answer. */
export const INSUFFICIENT_DATA_ANSWER =
  "I don't have enough information in the current match data to answer that accurately.";

export function isInsufficientAnswer(answer: string): boolean {
  return answer.toLowerCase().includes("i don't have enough information in the current match data");
}

const summarySchema = z.object({
  summary: z.string().trim().min(1).max(1200),
});

export function parseSummaryOutput(text: string): { summary: string } {
  const parsed = summarySchema.safeParse(extractJsonObject(text));
  if (!parsed.success) {
    throw new AIInvalidResponseError('Innings summary output failed validation');
  }
  const cleaned = parsed.data.summary.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 20 || cleaned.length > 900) {
    throw new AIInvalidResponseError('Innings summary length is out of bounds');
  }
  return { summary: cleaned };
}
