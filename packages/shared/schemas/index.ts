import { z } from 'zod';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  PREDICTION_BUCKETS,
  SIMULATE_ACTIONS,
} from '../constants/index.js';

// ── Auth ──────────────────────────────────────────────────────────────────────────────

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address')
  .max(254, 'Email is too long');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[a-zA-Z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const nameSchema = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(80, 'Name must be at most 80 characters');

export const signupSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required').max(128),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

// ── Simulator ──────────────────────────────────────────────────────────────────────────

export const simulateSchema = z.object({
  action: z.enum(SIMULATE_ACTIONS, { message: 'action must be step, pause, resume or status' }),
});

export type SimulateInput = z.infer<typeof simulateSchema>;

// ── Predictions ───────────────────────────────────────────────────────────────────────

export const createPredictionSchema = z.object({
  inningsNumber: z.coerce.number().int().min(1).max(2).optional(),
  overNumber: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;

// ── Chat ─────────────────────────────────────────────────────────────────────────────

export const createChatMessageSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Message cannot be empty')
    .max(CHAT_MESSAGE_MAX_LENGTH, `Message must be at most ${CHAT_MESSAGE_MAX_LENGTH} characters`),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;

// ── Ask the Match ───────────────────────────────────────────────────────────────────

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(500, 'Question must be at most 500 characters'),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;

// ── Query params ──────────────────────────────────────────────────────────────────────

/** `since` must be a non-negative integer; omitted defaults to 0. */
export const ballsQuerySchema = z.object({
  since: z
    .string()
    .regex(/^\d+$/, 'since must be a non-negative integer')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => Number.isSafeInteger(n), 'since is too large')
    .optional()
    .default(0),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer')
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= 1 && n <= 500, 'limit must be between 1 and 500')
    .optional()
    .default(100),
});

export const leaderboardQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
