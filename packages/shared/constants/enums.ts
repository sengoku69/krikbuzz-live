import { z } from 'zod';

/** Roles that exist in the system. Public signup always produces FAN. */
export const ROLES = ['FAN', 'ADMIN'] as const;
export const roleSchema = z.enum(ROLES);
export type Role = (typeof ROLES)[number];

export const MATCH_STATUSES = ['UPCOMING', 'LIVE', 'COMPLETED'] as const;
export const matchStatusSchema = z.enum(MATCH_STATUSES);
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const EXTRA_TYPES = ['WIDE', 'NO_BALL', 'BYE', 'LEG_BYE', 'PENALTY'] as const;
export const extraTypeSchema = z.enum(EXTRA_TYPES);
export type ExtraType = (typeof EXTRA_TYPES)[number];

export const WICKET_TYPES = [
  'BOWLED',
  'CAUGHT',
  'LBW',
  'RUN_OUT',
  'STUMPED',
  'HIT_WICKET',
  'RETIRED_HURT',
  'OTHER',
] as const;
export const wicketTypeSchema = z.enum(WICKET_TYPES);
export type WicketType = (typeof WICKET_TYPES)[number];

export const PREDICTION_BUCKETS = ['ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS'] as const;
export const predictionBucketSchema = z.enum(PREDICTION_BUCKETS);
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const MODERATION_STATUSES = ['PENDING', 'APPROVED', 'BLOCKED', 'FLAGGED'] as const;
export const moderationStatusSchema = z.enum(MODERATION_STATUSES);
export type ModerationStatus = (typeof MODERATION_STATUSES)[number];

export const COMMENTARY_PROVIDERS = ['AI', 'TEMPLATE'] as const;
export const commentaryProviderSchema = z.enum(COMMENTARY_PROVIDERS);
export type CommentaryProvider = (typeof COMMENTARY_PROVIDERS)[number];

export const INNINGS_STATUSES = ['IN_PROGRESS', 'COMPLETED'] as const;
export const inningsStatusSchema = z.enum(INNINGS_STATUSES);
export type InningsStatus = (typeof INNINGS_STATUSES)[number];

export const CYCLE_STATUSES = ['IN_PROGRESS', 'COMPLETED'] as const;
export const cycleStatusSchema = z.enum(CYCLE_STATUSES);
export type CycleStatus = (typeof CYCLE_STATUSES)[number];

export const DELIVERY_KINDS = ['NORMAL', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'] as const;
export const deliveryKindSchema = z.enum(DELIVERY_KINDS);
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];

export const PREDICTION_STATUSES = ['PENDING', 'SCORED', 'VOID'] as const;
export const predictionStatusSchema = z.enum(PREDICTION_STATUSES);
export type PredictionStatus = (typeof PREDICTION_STATUSES)[number];

export const SIMULATE_ACTIONS = ['step', 'pause', 'resume', 'status'] as const;
export const simulateActionSchema = z.enum(SIMULATE_ACTIONS);
export type SimulateAction = (typeof SIMULATE_ACTIONS)[number];
