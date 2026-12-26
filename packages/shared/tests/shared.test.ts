import { describe, expect, it } from 'vitest';
import {
  areBucketsAdjacent,
  bucketForRuns,
  scorePrediction,
  PREDICTION_BUCKET_DEFINITIONS,
} from '../constants/index.js';
import { loginSchema, signupSchema } from '../schemas/index.js';

describe('prediction scoring', () => {
  it('maps over totals to the correct bucket', () => {
    expect(bucketForRuns(0)).toBe('ZERO_TO_FIVE');
    expect(bucketForRuns(5)).toBe('ZERO_TO_FIVE');
    expect(bucketForRuns(6)).toBe('SIX_TO_TEN');
    expect(bucketForRuns(10)).toBe('SIX_TO_TEN');
    expect(bucketForRuns(11)).toBe('ELEVEN_PLUS');
    expect(bucketForRuns(36)).toBe('ELEVEN_PLUS');
  });

  it('awards 10 points for an exact bucket', () => {
    expect(scorePrediction('ZERO_TO_FIVE', 3)).toBe(10);
    expect(scorePrediction('SIX_TO_TEN', 8)).toBe(10);
    expect(scorePrediction('ELEVEN_PLUS', 14)).toBe(10);
  });

  it('awards 3 points for an adjacent bucket', () => {
    expect(scorePrediction('ZERO_TO_FIVE', 7)).toBe(3);
    expect(scorePrediction('SIX_TO_TEN', 4)).toBe(3);
    expect(scorePrediction('SIX_TO_TEN', 12)).toBe(3);
    expect(scorePrediction('ELEVEN_PLUS', 9)).toBe(3);
  });

  it('awards 0 points for non-adjacent buckets', () => {
    expect(scorePrediction('ZERO_TO_FIVE', 11)).toBe(0);
    expect(scorePrediction('ELEVEN_PLUS', 2)).toBe(0);
  });

  it('treats buckets as symmetric', () => {
    expect(areBucketsAdjacent('ZERO_TO_FIVE', 'SIX_TO_TEN')).toBe(true);
    expect(areBucketsAdjacent('SIX_TO_TEN', 'ZERO_TO_FIVE')).toBe(true);
    expect(areBucketsAdjacent('ZERO_TO_FIVE', 'ZERO_TO_FIVE')).toBe(false);
    expect(areBucketsAdjacent('ZERO_TO_FIVE', 'ELEVEN_PLUS')).toBe(false);
  });

  it('defines exactly the three required buckets', () => {
    expect(PREDICTION_BUCKET_DEFINITIONS.map((b) => b.label)).toEqual(['0–5', '6–10', '11+']);
  });
});

describe('auth schemas', () => {
  it('accepts a valid signup payload and normalises the email', () => {
    const parsed = signupSchema.parse({
      name: '  Demo User ',
      email: '  USER@Example.com ',
      password: 'SecurePassword123',
    });
    expect(parsed.email).toBe('user@example.com');
    expect(parsed.name).toBe('Demo User');
  });

  it('rejects short or weak passwords', () => {
    expect(
      signupSchema.safeParse({ name: 'A B', email: 'a@b.co', password: 'short1' }).success,
    ).toBe(false);
    expect(
      signupSchema.safeParse({ name: 'A B', email: 'a@b.co', password: 'alllettersonly' }).success,
    ).toBe(false);
  });

  it('rejects malformed emails', () => {
    expect(loginSchema.safeParse({ email: 'not-an-email', password: 'x' }).success).toBe(false);
  });
});
