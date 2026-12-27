#!/usr/bin/env node
/**
 * HTTP API load test (Phase 7).
 *
 * Measures latency and throughput for the key endpoints against a running API:
 *   GET  /api/health
 *   GET  /api/matches
 *   GET  /api/matches/:id
 *   GET  /api/matches/:id/balls?since=:seq
 *   GET  /api/matches/:id/leaderboard
 *   GET  /api/matches/:id/chat
 *   GET  /api/matches/:id/predictions      (authenticated fan)
 *   POST /api/matches/:id/ask              (authenticated fan; uses the mock AI
 *                                           adapter locally, so only run against
 *                                           non-production or with a small count)
 *
 * Read-only endpoints are hit hard; write endpoints are exercised with safe
 * limits so the test never floods the chat rate limiter or spends real AI
 * budget. Ask the Match is capped at ASK_REQUESTS (default 20) per run.
 *
 * Usage (API running):
 *   npm run test:load:api
 *   API_URL=http://localhost:4000 CONCURRENCY=10 DURATION_SECONDS=5 npm run test:load:api
 */
const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 10);
const DURATION_SECONDS = Number(process.env.DURATION_SECONDS ?? 5);
// The API's general limiter allows 3000 requests/min per IP (all /api/* routes
// share the budget). By default each scenario runs a short, bounded burst that
// stays inside that budget so a single-IP test measures real latency instead
// of 429s. Set RATE_LIMIT_PER_MINUTE to match your deployed limit, or run
// against multiple source IPs / a raised limit for sustained throughput tests.
const RATE_LIMIT_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 3000);
const PER_SCENARIO_BUDGET = Math.max(50, Math.floor((RATE_LIMIT_PER_MINUTE * 0.75) / 8));
const ASK_REQUESTS = Number(process.env.ASK_REQUESTS ?? 10);
const MATCH_ID = process.env.MATCH_ID ?? 'demo';

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function timed(fn) {
  const startedAt = process.hrtime.bigint();
  let status;
  try {
    const res = await fn();
    status = res.status;
  } catch {
    status = 0;
  }
  const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
  return { ms, status };
}

async function runScenario(name, request, options = {}) {
  const {
    concurrency = CONCURRENCY,
    durationSeconds = DURATION_SECONDS,
    total = PER_SCENARIO_BUDGET,
  } = options;
  const samples = [];
  const statusCounts = {};
  let errors = 0;
  let rateLimited = 0;
  const deadline = Date.now() + durationSeconds * 1000;
  let issued = 0;

  const worker = async () => {
    while (true) {
      if (issued >= total || Date.now() >= deadline) return;
      issued += 1;
      const result = await timed(request);
      samples.push(result.ms);
      const key = result.status === 0 ? 'network_error' : String(result.status);
      statusCounts[key] = (statusCounts[key] ?? 0) + 1;
      if (result.status === 429) rateLimited += 1;
      if (result.status === 0 || result.status >= 400) errors += 1;
    }
  };

  const wallStart = Date.now();
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const wallSeconds = Math.max(0.001, (Date.now() - wallStart) / 1000);
  samples.sort((a, b) => a - b);
  const avg = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0;
  return {
    scenario: name,
    requests: samples.length,
    rps: Number((samples.length / wallSeconds).toFixed(1)),
    statusCounts,
    errors,
    rateLimited,
    errorRatePct: samples.length ? Number(((errors / samples.length) * 100).toFixed(2)) : 0,
    latencyMs: {
      avg: Number(avg.toFixed(2)),
      p50: Number(percentile(samples, 0.5).toFixed(2)),
      p95: Number(percentile(samples, 0.95).toFixed(2)),
      p99: Number(percentile(samples, 0.99).toFixed(2)),
      max: Number((samples[samples.length - 1] ?? 0).toFixed(2)),
    },
  };
}

async function main() {
  console.log(
    `Krikbuzz HTTP load test — ${API_URL}, concurrency ${CONCURRENCY}, ${PER_SCENARIO_BUDGET} requests/scenario (limit ${RATE_LIMIT_PER_MINUTE}/min per IP)`,
  );
  const health = await fetch(`${API_URL}/api/health`);
  if (!health.ok) {
    console.error(
      `API not healthy at ${API_URL}/api/health (${health.status}). Is the API running?`,
    );
    process.exit(1);
  }
  const matchRes = await fetch(`${API_URL}/api/matches/${MATCH_ID}`);
  if (!matchRes.ok) {
    console.error(`Match "${MATCH_ID}" not found. Run the API once so the demo match is seeded.`);
    process.exit(1);
  }
  const match = (await matchRes.json()).match;
  const since = Math.max(0, match.sequence - 50);

  // A throwaway fan for authenticated read + ask scenarios.
  const email = `load-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const signup = await fetch(`${API_URL}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Load Test Fan', email, password: 'SecurePassword123' }),
  });
  const signupBody = await signup.json();
  const token = signupBody.token ?? null;
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};

  const results = [];
  results.push(await runScenario('GET /api/health', () => fetch(`${API_URL}/api/health`)));
  results.push(await runScenario('GET /api/matches', () => fetch(`${API_URL}/api/matches`)));
  results.push(
    await runScenario(`GET /api/matches/${MATCH_ID}`, () =>
      fetch(`${API_URL}/api/matches/${MATCH_ID}`),
    ),
  );
  results.push(
    await runScenario(`GET /api/matches/${MATCH_ID}/balls?since=`, () =>
      fetch(`${API_URL}/api/matches/${MATCH_ID}/balls?since=${since}`),
    ),
  );
  results.push(
    await runScenario(`GET /api/matches/${MATCH_ID}/leaderboard`, () =>
      fetch(`${API_URL}/api/matches/${MATCH_ID}/leaderboard`),
    ),
  );
  results.push(
    await runScenario(`GET /api/matches/${MATCH_ID}/chat`, () =>
      fetch(`${API_URL}/api/matches/${MATCH_ID}/chat?limit=50`),
    ),
  );
  if (token) {
    results.push(
      await runScenario(
        `GET /api/matches/${MATCH_ID}/predictions (auth)`,
        () => fetch(`${API_URL}/api/matches/${MATCH_ID}/predictions`, { headers: authHeaders }),
        { concurrency: Math.min(5, CONCURRENCY) },
      ),
    );
    results.push(
      await runScenario(
        `POST /api/matches/${MATCH_ID}/ask (auth, ${ASK_REQUESTS} total)`,
        () =>
          fetch(`${API_URL}/api/matches/${MATCH_ID}/ask`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ question: 'What is the current run rate?' }),
          }),
        { total: ASK_REQUESTS, concurrency: 2, durationSeconds: 120 },
      ),
    );
  }

  const totalRequests = results.reduce((sum, r) => sum + r.requests, 0);
  console.log(
    JSON.stringify(
      {
        matchId: MATCH_ID,
        concurrency: CONCURRENCY,
        rateLimitPerMinute: RATE_LIMIT_PER_MINUTE,
        totalRequests,
        results,
      },
      null,
      2,
    ),
  );

  const failed = results.filter((r) => r.errors > 0);
  if (failed.length > 0) {
    const limited = failed.every((f) => f.rateLimited === f.errors);
    console.error(
      `RESULT: FAIL — errors in: ${failed.map((f) => `${f.scenario} (${f.errorRatePct}%${f.rateLimited === f.errors ? ', all 429 rate-limited — raise RATE_LIMIT_PER_MINUTE or lower PER_SCENARIO_BUDGET' : ''})`).join('; ')}`,
    );
    void limited;
    process.exit(1);
  }
  console.log(`RESULT: PASS (${totalRequests} requests, no HTTP errors across all scenarios)`);
}

main().catch((err) => {
  console.error('API load test failed:', err);
  process.exit(1);
});
