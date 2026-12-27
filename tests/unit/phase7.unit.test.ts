import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../apps/server/src/config/env.js';
import { resolvePushConfig } from '../../apps/server/src/modules/notifications/notifications.config.js';
import { parseSummaryOutput } from '../../apps/server/src/modules/ai/schemas/ai.schemas.js';
import {
  MockAIProvider,
  summarizeFromEvidence,
} from '../../apps/server/src/modules/ai/providers/mock.provider.js';
import type { InningsSummaryEvidence } from '../../apps/server/src/modules/ai/ai-provider.interface.js';
import {
  parseRealtimeEvent,
  summaryEvent,
} from '../../apps/server/src/websocket/websocket.protocol.js';
import type { InningsSummaryView } from '@krikbuzz/shared';

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5433/db?schema=public',
  JWT_SECRET: 'x'.repeat(40),
} as NodeJS.ProcessEnv;

function env(overrides: Record<string, string> = {}) {
  return loadEnv({ ...baseEnv, ...overrides } as NodeJS.ProcessEnv);
}

// A structurally valid VAPID pair (65-byte public point, 32-byte private scalar).
const VALID_PUBLIC = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 7)]).toString(
  'base64url',
);
const VALID_PRIVATE = Buffer.alloc(32, 9).toString('base64url');

describe('push configuration', () => {
  it('is disabled when VAPID keys are missing', () => {
    const cfg = resolvePushConfig(env({ PUSH_VAPID_PUBLIC_KEY: '', PUSH_VAPID_PRIVATE_KEY: '' }));
    expect(cfg.enabled).toBe(false);
  });

  it('is enabled with valid VAPID keys and defaults', () => {
    const cfg = resolvePushConfig(
      env({ PUSH_VAPID_PUBLIC_KEY: VALID_PUBLIC, PUSH_VAPID_PRIVATE_KEY: VALID_PRIVATE }),
    );
    expect(cfg.enabled).toBe(true);
    expect(cfg.publicKey).toBe(VALID_PUBLIC);
    expect(cfg.subject).toBe('mailto:admin@krikbuzz.local');
    expect(cfg.predictionResults).toBe(true);
  });

  it('disables itself when keys are malformed instead of crashing', () => {
    const cfg = resolvePushConfig(
      env({ PUSH_VAPID_PUBLIC_KEY: 'not-a-key', PUSH_VAPID_PRIVATE_KEY: 'also-bad' }),
    );
    expect(cfg.enabled).toBe(false);
  });

  it('allows prediction-result pushes to be turned off', () => {
    const cfg = resolvePushConfig(
      env({
        PUSH_VAPID_PUBLIC_KEY: VALID_PUBLIC,
        PUSH_VAPID_PRIVATE_KEY: VALID_PRIVATE,
        PUSH_PREDICTION_RESULTS: 'false',
      }),
    );
    expect(cfg.predictionResults).toBe(false);
  });
});

describe('AI innings summary output validation', () => {
  it('parses a valid JSON summary and normalises whitespace', () => {
    const long = 'Mumbai Strikers posted a strong total with several key contributions.';
    expect(parseSummaryOutput(JSON.stringify({ summary: `  ${long}\n  ` })).summary).toBe(long);
    expect(parseSummaryOutput('```json\n{"summary":"' + long + '"}\n```').summary).toBe(long);
  });

  it('rejects empty, too short, too long and non-JSON output', () => {
    expect(() => parseSummaryOutput('{"summary":""}')).toThrow();
    expect(() => parseSummaryOutput('{"summary":"Too short."}')).toThrow();
    expect(() => parseSummaryOutput(JSON.stringify({ summary: 'x'.repeat(1000) }))).toThrow();
    expect(() => parseSummaryOutput('no json here')).toThrow();
  });
});

describe('mock innings summary generation', () => {
  const evidence: InningsSummaryEvidence = {
    matchId: 'demo',
    cycleNumber: 1,
    inningsNumber: 1,
    battingTeam: 'Mumbai Strikers',
    bowlingTeam: 'Chennai Chargers',
    totalRuns: 162,
    wickets: 6,
    legalBalls: 120,
    overs: '20.0',
    runRate: 8.1,
    target: null,
    ending: 'Overs completed',
    firstInnings: null,
    topBatters: [
      {
        name: 'Arjun Deshmukh',
        runs: 64,
        balls: 42,
        fours: 7,
        sixes: 2,
        strikeRate: 152.38,
        out: true,
      },
    ],
    topBowlers: [
      {
        name: 'Sathish Kumar',
        overs: '4.0',
        legalBalls: 24,
        runsConceded: 28,
        wickets: 3,
        economy: 7,
      },
    ],
    boundaryRuns: { fours: 14, sixes: 5, runs: 86, sharePercent: 53.09 },
    fallOfWickets: [{ wicket: 1, runs: 40, over: '4.3', batter: 'Rohan Kulkarni' }],
    overProgression: [{ over: 1, runs: 9, cumulativeRuns: 9, cumulativeWickets: 0 }],
    bestOver: { over: 17, runs: 19 },
    topPartnership: { runs: 58, balls: 36, batters: ['Arjun Deshmukh', 'Vikram Nair'] },
    dotBalls: 38,
  };

  it('produces a deterministic narrative grounded only in evidence fields', async () => {
    const provider = new MockAIProvider();
    const first = await provider.generateInningsSummary(evidence);
    const second = await provider.generateInningsSummary(evidence);
    expect(first).toEqual(second);
    expect(first.summary).toContain('Mumbai Strikers');
    expect(first.summary).toContain('162/6');
    expect(first.summary).toContain('20.0 overs');
    expect(first.summary).toContain('Arjun Deshmukh');
    expect(first.summary).toContain('64');
    expect(first.summary).toContain('Sathish Kumar');
    expect(first.summary).toContain('3/28');
    expect(first.summary).toContain('over 17');
    expect(first.summary).toContain('19 runs');
    expect(summarizeFromEvidence(evidence)).toBe(first.summary);
  });

  it('never mentions a second innings or target when none exists', () => {
    const text = summarizeFromEvidence(evidence);
    expect(text).not.toMatch(/earlier made|chase|target/i);
  });
});

describe('summary realtime event', () => {
  const view: InningsSummaryView = {
    id: 's1',
    matchId: 'demo',
    inningsId: 'i1',
    cycleNumber: 1,
    inningsNumber: 1,
    status: 'COMPLETED',
    summary: 'A fine innings.',
    provider: 'mock',
    model: 'mock-rules-v1',
    generatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };

  it('round-trips through the Redis protocol validator', () => {
    const event = summaryEvent('demo', view);
    expect(parseRealtimeEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  });

  it('rejects malformed summary events', () => {
    expect(parseRealtimeEvent({ type: 'summary', matchId: 'demo' })).toBeNull();
    expect(
      parseRealtimeEvent({ type: 'summary', matchId: 'demo', summary: { id: 'x' } }),
    ).toBeNull();
    expect(
      parseRealtimeEvent({
        type: 'summary',
        matchId: 'demo',
        summary: { ...view, summary: null },
      }),
    ).toBeNull();
  });
});
