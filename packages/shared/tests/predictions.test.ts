import { describe, expect, it } from 'vitest';
import {
  BUCKET_TO_WIRE,
  PREDICTION_BUCKET_DEFINITIONS,
  WIRE_PREDICTION_BUCKETS,
  WIRE_TO_BUCKET,
  bucketForRuns,
  bucketDisplayLabel,
  calculatePredictionAccuracy,
  normalizeWireBucketValue,
  rankLeaderboard,
  scorePrediction,
} from '../src/index.js';

describe('prediction bucket mapping and scoring', () => {
  it('exposes exactly the three wire buckets 0-5, 6-10 and 11+', () => {
    expect([...WIRE_PREDICTION_BUCKETS]).toEqual(['0-5', '6-10', '11+']);
    expect(PREDICTION_BUCKET_DEFINITIONS.map((d) => d.value)).toEqual(['0-5', '6-10', '11+']);
    expect(PREDICTION_BUCKET_DEFINITIONS.map((d) => d.label)).toEqual(['0–5', '6–10', '11+']);
  });

  it('round-trips wire labels and database enums', () => {
    for (const wire of WIRE_PREDICTION_BUCKETS) {
      expect(BUCKET_TO_WIRE[WIRE_TO_BUCKET[wire]]).toBe(wire);
    }
    expect(bucketDisplayLabel('SIX_TO_TEN')).toBe('6–10');
  });

  it('normalises hyphen, en-dash and whitespace forms; rejects anything else', () => {
    expect(normalizeWireBucketValue('0-5')).toBe('0-5');
    expect(normalizeWireBucketValue('0–5')).toBe('0-5');
    expect(normalizeWireBucketValue(' 6 - 10 ')).toBe('6-10');
    expect(normalizeWireBucketValue('11+')).toBe('11+');
    expect(normalizeWireBucketValue('12+')).toBeNull();
    expect(normalizeWireBucketValue('low')).toBeNull();
    expect(normalizeWireBucketValue('')).toBeNull();
  });

  it('scores exact / adjacent / non-adjacent buckets per the assignment table', () => {
    // | Actual | Prediction | Points |
    expect(scorePrediction('ZERO_TO_FIVE', 4)).toBe(10);
    expect(scorePrediction('SIX_TO_TEN', 8)).toBe(10);
    expect(scorePrediction('ELEVEN_PLUS', 15)).toBe(10);
    expect(scorePrediction('ZERO_TO_FIVE', 8)).toBe(3);
    expect(scorePrediction('SIX_TO_TEN', 12)).toBe(3);
    expect(scorePrediction('ZERO_TO_FIVE', 18)).toBe(0);
    expect(scorePrediction('ELEVEN_PLUS', 4)).toBe(0);
  });

  it('handles bucket boundaries correctly', () => {
    expect(bucketForRuns(0)).toBe('ZERO_TO_FIVE');
    expect(bucketForRuns(5)).toBe('ZERO_TO_FIVE');
    expect(bucketForRuns(6)).toBe('SIX_TO_TEN');
    expect(bucketForRuns(10)).toBe('SIX_TO_TEN');
    expect(bucketForRuns(11)).toBe('ELEVEN_PLUS');
  });
});

describe('prediction accuracy', () => {
  it('computes exact / scored × 100 rounded to one decimal', () => {
    expect(calculatePredictionAccuracy(8, 10)).toBe(80);
    expect(calculatePredictionAccuracy(1, 3)).toBe(33.3);
    expect(calculatePredictionAccuracy(2, 3)).toBe(66.7);
    expect(calculatePredictionAccuracy(0, 5)).toBe(0);
  });

  it('handles zero scored predictions safely', () => {
    expect(calculatePredictionAccuracy(0, 0)).toBe(0);
    expect(Number.isNaN(calculatePredictionAccuracy(0, 0))).toBe(false);
  });
});

describe('leaderboard ranking', () => {
  const base = {
    userId: 'u',
    points: 0,
    exactPredictions: 0,
    adjacentPredictions: 0,
    achievedAt: null as string | null,
  };

  it('ranks by points descending', () => {
    const ranked = rankLeaderboard([
      { ...base, userId: 'a', points: 10, exactPredictions: 1 },
      { ...base, userId: 'b', points: 30, exactPredictions: 3 },
      { ...base, userId: 'c', points: 20, exactPredictions: 2 },
    ]);
    expect(ranked.map((e) => [e.userId, e.rank])).toEqual([
      ['b', 1],
      ['c', 2],
      ['a', 3],
    ]);
  });

  it('uses exact predictions and adjacent predictions as tie-breakers', () => {
    // Fully tied entries (including the same achievement time) share a rank.
    const exactTie = rankLeaderboard([
      {
        ...base,
        userId: 'a',
        points: 13,
        exactPredictions: 1,
        adjacentPredictions: 1,
        achievedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        ...base,
        userId: 'b',
        points: 13,
        exactPredictions: 1,
        adjacentPredictions: 1,
        achievedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(exactTie.map((e) => e.rank)).toEqual([1, 1]);

    // Different exact count with equal points (theoretically possible if rules change).
    const ranked = rankLeaderboard([
      { ...base, userId: 'a', points: 10, exactPredictions: 0, adjacentPredictions: 1 },
      { ...base, userId: 'b', points: 10, exactPredictions: 1, adjacentPredictions: 0 },
    ]);
    expect(ranked.map((e) => e.userId)).toEqual(['b', 'a']);

    // Adjacent tie-breaker after equal points and exact counts.
    const adjacent = rankLeaderboard([
      { ...base, userId: 'a', points: 0, exactPredictions: 0, adjacentPredictions: 0 },
      { ...base, userId: 'b', points: 0, exactPredictions: 0, adjacentPredictions: 2 },
    ]);
    expect(adjacent.map((e) => e.userId)).toEqual(['b', 'a']);
  });

  it('breaks ties by earliest achievement of the tied score', () => {
    const ranked = rankLeaderboard([
      {
        ...base,
        userId: 'late',
        points: 23,
        exactPredictions: 2,
        adjacentPredictions: 1,
        achievedAt: '2026-01-01T12:05:00.000Z',
      },
      {
        ...base,
        userId: 'early',
        points: 23,
        exactPredictions: 2,
        adjacentPredictions: 1,
        achievedAt: '2026-01-01T12:01:00.000Z',
      },
    ]);
    expect(ranked.map((e) => e.userId)).toEqual(['early', 'late']);
    expect(ranked.map((e) => e.rank)).toEqual([1, 2]);
  });

  it('uses userId as a stable deterministic final tie-breaker with equal ranks', () => {
    const ranked = rankLeaderboard([
      {
        ...base,
        userId: 'zoe',
        points: 10,
        exactPredictions: 1,
        achievedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        ...base,
        userId: 'amy',
        points: 10,
        exactPredictions: 1,
        achievedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        ...base,
        userId: 'bob',
        points: 10,
        exactPredictions: 1,
        achievedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    expect(ranked.map((e) => e.userId)).toEqual(['amy', 'bob', 'zoe']);
    expect(ranked.map((e) => e.rank)).toEqual([1, 1, 1]);
  });

  it('uses standard competition ranking (1, 1, 3)', () => {
    const ranked = rankLeaderboard([
      { ...base, userId: 'a', points: 30, exactPredictions: 3 },
      { ...base, userId: 'b', points: 30, exactPredictions: 3 },
      { ...base, userId: 'c', points: 10, exactPredictions: 1 },
      { ...base, userId: 'd', points: 0, exactPredictions: 0 },
    ]);
    // a and b share rank 1; c takes rank 3; d takes rank 4.
    expect(ranked.map((e) => [e.userId, e.rank])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
      ['d', 4],
    ]);
  });

  it('returns an empty leaderboard for no entries', () => {
    expect(rankLeaderboard([])).toEqual([]);
  });
});
