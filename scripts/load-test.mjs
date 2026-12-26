#!/usr/bin/env node
/**
 * 50-client realtime load test (Phase 3 evaluation).
 *
 * Usage: npm run test:load
 *
 * Connects 50 native WebSocket clients to a running API server at
 * `/ws?matchId=demo&since=<current>`, triggers persisted deliveries through the
 * admin simulate endpoint (or relies on the running simulator), and measures:
 *   - connection success rate
 *   - per-client missing / duplicate / out-of-order events
 *   - end-to-end latency (send → receive) per ball per client
 *
 * Environment:
 *   API_URL       API base URL (default http://localhost:4000)
 *   WS_URL        WebSocket base URL (default ws://localhost:4000)
 *   MATCH_ID      match id (default demo)
 *   CLIENTS       number of clients (default 50)
 *   BALLS         persisted balls to generate (default 10)
 *   ADMIN_EMAIL / ADMIN_PASSWORD  admin credentials used to step deliveries
 *                                 (if unset, the test relies on the automatic
 *                                 simulator and measures arrivals only).
 */
import { WebSocket } from 'ws';

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const WS_URL = (process.env.WS_URL ?? 'ws://localhost:4000').replace(/\/$/, '');
const MATCH_ID = process.env.MATCH_ID ?? 'demo';
const CLIENTS = Number(process.env.CLIENTS ?? 50);
const BALLS = Number(process.env.BALLS ?? 10);

async function api(path, options = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function main() {
  console.log(
    `Krikbuzz realtime load test — ${CLIENTS} clients, ${BALLS} balls, match "${MATCH_ID}"`,
  );

  // Current sequence so every client receives only new balls.
  const matchRes = await api(`/api/matches/${MATCH_ID}`);
  if (matchRes.status !== 200) {
    console.error(`Match "${MATCH_ID}" not found at ${API_URL}. Is the API running?`);
    process.exit(1);
  }
  const startSeq = matchRes.body.match.sequence;
  console.log(`Baseline sequence: ${startSeq}`);

  let adminToken = null;
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.ADMIN_EMAIL,
        password: process.env.ADMIN_PASSWORD,
      }),
    });
    if (login.status !== 200) {
      console.error(`Admin login failed (${login.status}).`);
      process.exit(1);
    }
    adminToken = login.body.token;
  } else {
    console.log(
      'ADMIN_EMAIL/ADMIN_PASSWORD not set — relying on the automatic simulator for deliveries.',
    );
  }

  const clients = [];
  let connected = 0;
  let failedConnections = 0;

  const connectOne = (index) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`${WS_URL}/ws?matchId=${MATCH_ID}&since=${startSeq}`);
      const received = [];
      let settled = false;
      const client = { index, ws, received, connectedAt: 0 };
      ws.on('open', () => {
        client.connectedAt = Date.now();
        connected += 1;
        settled = true;
        resolve(client);
      });
      ws.on('message', (raw) => {
        const at = Date.now();
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball') received.push({ seq: msg.seq, at });
        } catch {
          // ignore
        }
      });
      ws.on('error', () => {
        if (!settled) {
          settled = true;
          failedConnections += 1;
          resolve(client);
        }
      });
      ws.on('close', () => {
        if (!settled) {
          settled = true;
          failedConnections += 1;
          resolve(client);
        }
      });
    });

  const connectStart = Date.now();
  for (let i = 0; i < CLIENTS; i += 1) clients.push(await connectOne(i));
  // Wait for any pending handshakes to settle.
  await new Promise((r) => setTimeout(r, 300));
  console.log(
    `Connections: ${connected}/${CLIENTS} established in ${Date.now() - connectStart}ms (${failedConnections} failed)`,
  );

  const sentAt = new Map();
  let produced = 0;

  if (adminToken) {
    for (let i = 0; i < BALLS; i += 1) {
      const t = Date.now();
      const res = await api(`/api/matches/${MATCH_ID}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'step' }),
      });
      if (res.status !== 200 || !res.body.ball) {
        console.error(`Step failed (${res.status}): ${JSON.stringify(res.body)}`);
        break;
      }
      sentAt.set(res.body.ball.sequence, t);
      produced += 1;
      // Small spacing so each ball is distinct.
      await new Promise((r) => setTimeout(r, 30));
    }
  } else {
    // Wait for the automatic simulator to produce BALLS balls (up to 60s).
    const deadline = Date.now() + 60_000;
    while (produced < BALLS && Date.now() < deadline) {
      const m = await api(`/api/matches/${MATCH_ID}`);
      const seq = m.body.match.sequence;
      if (seq >= startSeq + BALLS) {
        produced = seq - startSeq;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  // Allow deliveries to arrive.
  const target = startSeq + produced;
  const waitDeadline = Date.now() + 5000;
  while (Date.now() < waitDeadline) {
    if (clients.every((c) => c.received.some((r) => r.seq >= target))) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  let missingTotal = 0;
  let duplicateTotal = 0;
  let outOfOrderTotal = 0;
  let clientsWithAll = 0;
  const latencies = [];

  for (const client of clients) {
    const seqs = client.received.map((r) => r.seq);
    const expected = Array.from({ length: produced }, (_, i) => startSeq + 1 + i);
    const missing = expected.filter((s) => !seqs.includes(s)).length;
    const duplicates = seqs.length - new Set(seqs).size;
    let outOfOrder = 0;
    for (let i = 1; i < seqs.length; i += 1) if (seqs[i] <= seqs[i - 1]) outOfOrder += 1;
    missingTotal += missing;
    duplicateTotal += duplicates;
    outOfOrderTotal += outOfOrder;
    if (missing === 0 && duplicates === 0) clientsWithAll += 1;
    for (const r of client.received) {
      const sent = sentAt.get(r.seq);
      if (sent !== undefined) latencies.push(r.at - sent);
    }
  }

  latencies.sort((a, b) => a - b);
  const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const stats = {
    clients: CLIENTS,
    connected,
    failedConnections,
    ballsGenerated: produced,
    expectedDeliveries: CLIENTS * produced,
    deliveriesMeasured: latencies.length,
    clientsWithAllBalls: clientsWithAll,
    missingTotal,
    duplicateTotal,
    outOfOrderTotal,
    latencyMs: {
      avg: Number(avg.toFixed(2)),
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99),
      max: latencies.length ? latencies[latencies.length - 1] : 0,
    },
  };
  console.log(JSON.stringify(stats, null, 2));

  for (const c of clients) c.ws.close();

  const ok =
    connected === CLIENTS &&
    missingTotal === 0 &&
    duplicateTotal === 0 &&
    outOfOrderTotal === 0 &&
    stats.latencyMs.max < 1000;
  console.log(ok ? 'RESULT: PASS (every ball reached every client within 1s)' : 'RESULT: FAIL');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
