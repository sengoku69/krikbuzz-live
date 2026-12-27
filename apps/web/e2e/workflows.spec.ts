import { expect, test, type Page } from '@playwright/test';
import { TEST_PASSWORD, loginViaUi, provisionAdmin, signupViaUi, uniqueSuffix } from './helpers';

/**
 * Cross-feature product workflows A–F (Phase 6). Every workflow drives the real
 * backend through the browser; nothing is stubbed except the explicit
 * "AI unavailable" 503 path in Workflow D (frontend error-handling check).
 */

const DEMO = 'demo';

async function matchOverview(page: Page): Promise<{
  sequence: number;
  currentScore: number;
  wickets: number;
  legalBalls: number;
  simulator: { running: boolean; paused: boolean; lastSequence: number } | null;
}> {
  const res = await page.request.get(`/api/matches/${DEMO}`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { match: Awaited<ReturnType<typeof matchOverview>> };
  return body.match;
}

test.describe('Krikbuzz Live — cross-feature workflows', () => {
  test('Workflow A — new fan registers, logs in, opens the live match, receives ball updates and AI commentary', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const suffix = uniqueSuffix();
    const name = `Workflow A ${suffix}`;
    const email = `wf-a-${suffix}@example.com`;

    // 1. Open Krikbuzz Live.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your match centre, live.' })).toBeVisible();
    await expect(page.getByText('Featured match')).toBeVisible();

    // 2. Register an account through the real signup form.
    await page.getByRole('link', { name: 'Sign up' }).first().click();
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByLabel('Confirm password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /Create account/i }).click();
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });

    // 3. Log out, then log back in with the new credentials.
    await page
      .getByRole('button', { name: /Log out/i })
      .first()
      .click();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible({
      timeout: 15_000,
    });
    await loginViaUi(page, email, TEST_PASSWORD);
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });

    // 4–5. Browse matches (featured live match on Home) and open the demo match.
    const openLive = page.getByRole('link', { name: /Open live match centre/i }).first();
    await expect(openLive).toBeVisible();
    await openLive.click();
    await expect(page).toHaveURL(/\/matches\/demo$/);
    await expect(page.getByRole('heading', { name: /Demo Match/i })).toBeVisible();
    await expect(page.getByText('Demo · simulated feed')).toBeVisible();

    // 6. Live scoreboard fed by persisted state, socket connected.
    await expect(page.locator('[data-testid="realtime-status"]').first()).toHaveAttribute(
      'data-status',
      'live',
      { timeout: 15_000 },
    );
    const score = page.getByTestId('live-score');
    const overs = page.getByTestId('live-overs');
    await expect(score).toBeVisible();
    await expect(score).toHaveText(/^\d+\/\d+$/);
    const scoreBefore = await score.innerText();
    const oversBefore = await overs.innerText();

    // 7. Receive ball updates over the WebSocket: the scoreboard (refreshed from
    // the server on each socket ball) changes without reloading the page.
    await expect
      .poll(async () => `${await score.innerText()}|${await overs.innerText()}`, {
        timeout: 25_000,
        intervals: [500],
      })
      .not.toBe(`${scoreBefore}|${oversBefore}`);

    // 8. AI commentary is attached to persisted deliveries in the timeline.
    await expect(page.getByTestId('commentary-line').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('list', { name: 'Ball-by-ball timeline' })).toBeVisible();
  });

  test('Workflow B — predict the next over from the Match Centre, get scored, and see the leaderboard update', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const suffix = uniqueSuffix();
    const name = `Workflow B ${suffix}`;
    const email = `wf-b-${suffix}@example.com`;
    await signupViaUi(page, name, email);

    // 1–2. Open the live match; the panel shows the server-authoritative next unstarted over.
    await page.goto('/matches/demo');
    await expect(page.getByRole('heading', { name: 'Over prediction' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/^Over \d+$/).first()).toBeVisible({ timeout: 15_000 });

    // 3–4. Choose a bucket (6–10) and submit. Retry if the over starts mid-submit:
    // the backend rejects with PREDICTION_LOCKED and the panel refreshes.
    const bucketButton = page.getByRole('button', { name: /^6–10/ });
    const submit = page.getByRole('button', { name: /Submit 6–10/ });
    const saved = page.getByTestId('prediction-saved');
    let confirmed = false;
    for (let attempt = 0; attempt < 4 && !confirmed; attempt += 1) {
      await expect(bucketButton).toBeEnabled({ timeout: 10_000 });
      await bucketButton.click();
      await expect(submit).toBeEnabled();
      await submit.click();
      try {
        await expect(saved).toContainText('Prediction saved', { timeout: 3000 });
        confirmed = true;
      } catch {
        await page.waitForTimeout(1200);
      }
    }
    await expect(saved).toContainText('Prediction saved');

    // 5–6. Confirm the selection is saved and editing is blocked (server + UI).
    await expect(page.getByRole('button', { name: /Prediction saved/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^0–5/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^11\+/ })).toBeDisabled();

    const stateRes = await page.request.get(`/api/matches/${DEMO}/predictions`);
    expect(stateRes.status()).toBe(200);
    const state = (await stateRes.json()) as {
      predictions: Array<{
        id: string;
        over: number;
        innings: number;
        bucket: string;
        status: string;
        actualRuns: number | null;
        actualBucket: string | null;
        points: number | null;
      }>;
    };
    const submitted = state.predictions.find((p) => p.status === 'PENDING');
    expect(submitted, 'pending prediction exists').toBeTruthy();
    const { id: predictionId, innings, over, bucket } = submitted!;
    // A second submission for the same over is rejected by the server (immutable).
    const duplicate = await page.request.post(`/api/matches/${DEMO}/predictions`, {
      data: { innings, over, bucket: '0-5' },
    });
    expect([409, 422]).toContain(duplicate.status());

    // 7–9. Wait for the real simulator to complete that over → verify actual runs & points.
    let scored: typeof submitted | undefined;
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/api/matches/${DEMO}/predictions`);
          const body = (await res.json()) as { predictions: typeof state.predictions };
          scored = body.predictions.find((p) => p.id === predictionId);
          return scored?.status ?? 'PENDING';
        },
        { timeout: 90_000, intervals: [1500] },
      )
      .toBe('SCORED');
    expect(typeof scored!.actualRuns).toBe('number');
    expect(scored!.actualBucket).toBeTruthy();
    const order = ['0-5', '6-10', '11+'];
    const expectedBucket =
      scored!.actualRuns! <= 5 ? '0-5' : scored!.actualRuns! <= 10 ? '6-10' : '11+';
    expect(scored!.actualBucket).toBe(expectedBucket);
    const distance = Math.abs(order.indexOf(bucket) - order.indexOf(expectedBucket));
    const expectedPoints = distance === 0 ? 10 : distance === 1 ? 3 : 0;
    expect(scored!.points).toBe(expectedPoints);

    // 10–11. The leaderboard shows this fan ranked with the points earned.
    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Top predictors' })).toBeVisible();
    const row = page.getByTestId('leaderboard-row').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toContainText(String(expectedPoints));
  });

  test('Workflow C — fan chat: history, moderation approval, rejected abuse (422), broadcast and rate limit', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const suffix = uniqueSuffix();
    await signupViaUi(page, `Wf C Fan ${suffix}`, `wf-c-${suffix}@example.com`);

    // History: another fan posts a message first; it must load as approved history.
    const other = await page.request.post('/api/auth/signup', {
      data: {
        name: 'Wf C Other',
        email: `wf-c-other-${suffix}@example.com`,
        password: TEST_PASSWORD,
      },
    });
    expect(other.status()).toBe(201);
    const otherToken = ((await other.json()) as { token: string }).token;
    const historyText = `Earlier message ${suffix}`;
    const historyPost = await page.request.post(`/api/matches/${DEMO}/chat`, {
      headers: { Authorization: `Bearer ${otherToken}` },
      data: { message: historyText },
    });
    expect(historyPost.status()).toBe(201);

    // 1–2. Open match chat and load historical messages.
    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: 'Match-day conversation' })).toBeVisible();
    await expect(page.getByTestId('chat-message').filter({ hasText: historyText })).toBeVisible({
      timeout: 15_000,
    });

    const input = page.getByRole('textbox', { name: 'Message' });
    const send = page.getByTestId('chat-send');

    // 3–5. Acceptable message → moderation approves → persisted → broadcast back.
    const approvedText = `Wf C approved ${suffix}`;
    await input.fill(approvedText);
    await send.click();
    await expect(page.getByTestId('chat-message').filter({ hasText: approvedText })).toBeVisible({
      timeout: 10_000,
    });
    // Visible to the public (approved) history endpoint.
    const publicHistory = await page.request.get(`/api/matches/${DEMO}/chat?limit=100`);
    expect(await publicHistory.text()).toContain(approvedText);

    // 6–8. Abusive message → HTTP 422 + UI notice, never public.
    const abusiveText = `You are an idiot ${suffix}`;
    const direct = await page.request.post(`/api/matches/${DEMO}/chat`, {
      data: { message: abusiveText },
    });
    expect(direct.status()).toBe(422);
    expect(((await direct.json()) as { error: { code: string } }).error.code).toBe(
      'MESSAGE_REJECTED',
    );
    await input.fill(abusiveText);
    await send.click();
    const notice = page.getByTestId('chat-notice');
    await expect(notice).toHaveAttribute('data-code', 'MESSAGE_REJECTED', { timeout: 10_000 });
    await expect(page.getByTestId('chat-message').filter({ hasText: abusiveText })).toHaveCount(0);
    const afterReject = await page.request.get(`/api/matches/${DEMO}/chat?limit=100`);
    expect(await afterReject.text()).not.toContain(abusiveText);

    // 9–10. Rate limit (5 messages / 10 s per user): keep posting until the limiter
    // responds. The rejected attempt above already consumed a slot.
    let limitedText: string | null = null;
    for (let i = 0; i < 4 && !limitedText; i += 1) {
      const text = `Wf C rapid ${suffix}-${i}`;
      await input.fill(text);
      await send.click();
      // Read the notice without blocking: getAttribute() waits for the element
      // to exist, so only query it when the notice is actually mounted.
      const noticeCode = async () =>
        (await notice.count()) > 0 ? notice.getAttribute('data-code', { timeout: 500 }) : null;
      const outcome = await expect
        .poll(
          async () => {
            if ((await noticeCode()) === 'CHAT_RATE_LIMITED') return 'limited';
            const shown = await page.getByTestId('chat-message').filter({ hasText: text }).count();
            return shown > 0 ? 'posted' : 'wait';
          },
          { timeout: 8000, intervals: [150] },
        )
        .not.toBe('wait')
        .then(async () => ((await noticeCode()) === 'CHAT_RATE_LIMITED' ? 'limited' : 'posted'));
      if (outcome === 'limited') limitedText = text;
    }
    expect(limitedText, 'rate limiter engaged').not.toBeNull();
    await expect(notice).toHaveAttribute('data-code', 'CHAT_RATE_LIMITED');
    await expect(notice).toContainText(/5 messages every 10 seconds/i);
    await expect(notice).toContainText(/try again in/i);
    // The rate-limited message is not shown as sent and the text stays for retry.
    await expect(page.getByTestId('chat-message').filter({ hasText: limitedText! })).toHaveCount(0);
    await expect(input).toHaveValue(limitedText!);
  });

  test('Workflow D — Ask the Match: suggestions, grounded answer, follow-up, insufficient data and AI-unavailable state', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const suffix = uniqueSuffix();
    await signupViaUi(page, `Wf D Fan ${suffix}`, `wf-d-${suffix}@example.com`);
    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();

    const input = page.getByLabel('Ask a question about the match');
    const send = page.getByTestId('ask-send');
    const answers = page.getByTestId('ask-answer');

    // 1–4. Select a suggested question → database-grounded answer with sources.
    await expect(page.getByTestId('ask-suggestion').first()).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('ask-suggestion').first().click();
    await expect(answers.first()).toBeVisible({ timeout: 15_000 });
    await expect(answers.first()).toContainText('From:');

    // 5. Ask a typed follow-up.
    await input.fill('What happened in the last over?');
    await send.click();
    await expect(answers).toHaveCount(2, { timeout: 15_000 });
    await expect(answers.nth(1)).toContainText('From:');

    // 6–7. Unsupported question → honest insufficient-information response.
    await input.fill('What is the weather in Mumbai?');
    await send.click();
    await expect(answers).toHaveCount(3, { timeout: 15_000 });
    await expect(answers.nth(2)).toContainText("I don't have enough information");
    await expect(answers.nth(2)).toContainText('Insufficient data');

    // 8. AI unavailable state (simulated 503 from the provider path): the UI shows
    // the server message, does not fabricate an answer, and keeps the question.
    await page.route('**/api/matches/demo/ask', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'AI_UNAVAILABLE',
            message: 'The AI assistant is temporarily unavailable. Please try again shortly.',
          },
        }),
      }),
    );
    await input.fill('Who is the top scorer?');
    await send.click();
    const errorBox = page.getByTestId('ask-error');
    await expect(errorBox).toBeVisible({ timeout: 10_000 });
    await expect(errorBox).toContainText(/temporarily unavailable/i);
    await expect(answers).toHaveCount(3);
    await expect(input).toHaveValue('Who is the top scorer?');
    await page.unroute('**/api/matches/demo/ask');
  });

  test('Workflow E — two fans receive the same balls and chat; an offline fan catches up on replay and chat after reconnecting', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const suffix = uniqueSuffix();
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    try {
      await signupViaUi(
        await contextA.newPage(),
        `Wf E A ${suffix}`,
        `wf-e-a-${suffix}@example.com`,
      );
      await signupViaUi(
        await contextB.newPage(),
        `Wf E B ${suffix}`,
        `wf-e-b-${suffix}@example.com`,
      );
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();

      // Fan B's WebSocket goes through a controllable proxy so we can simulate an outage.
      let blocked = false;
      let active: { drop: () => void } | null = null;
      await pageB.routeWebSocket(/\/ws\?/, (ws) => {
        if (blocked) {
          ws.close({ code: 1006, reason: 'simulated outage' });
          return;
        }
        const server = ws.connectToServer();
        server.onMessage((msg) => ws.send(msg));
        ws.onMessage((msg) => server.send(msg));
        active = { drop: () => ws.close({ code: 1006, reason: 'simulated outage' }) };
      });

      // 1–2. Both fans connect to the same match.
      await pageA.goto('/matches/demo');
      await pageB.goto('/matches/demo');
      const statusA = pageA.locator('[data-testid="realtime-status"]').first();
      const statusB = pageB.locator('[data-testid="realtime-status"]').first();
      await expect(statusA).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
      await expect(statusB).toHaveAttribute('data-status', 'live', { timeout: 15_000 });

      // 3. Both receive the same ball events: after new deliveries, their scoreboards agree.
      const oversA = pageA.getByTestId('live-overs');
      const oversB = pageB.getByTestId('live-overs');
      const startOvers = await pageA.getByTestId('live-overs').innerText();
      await expect
        .poll(
          async () => {
            const a = await oversA.innerText();
            const b = await oversB.innerText();
            return a === b && a !== startOvers;
          },
          { timeout: 25_000, intervals: [500] },
        )
        .toBe(true);
      await expect
        .poll(
          async () =>
            (await pageA.getByTestId('live-score').innerText()) ===
            (await pageB.getByTestId('live-score').innerText()),
          { timeout: 10_000, intervals: [400] },
        )
        .toBe(true);

      // 4–5. Fan A posts a chat message → both fans receive it in realtime.
      const chatText = `Wf E live cheer ${suffix}`;
      const inputA = pageA.getByRole('textbox', { name: 'Message' });
      await inputA.fill(chatText);
      await pageA.getByTestId('chat-send').click();
      await expect(pageA.getByTestId('chat-message').filter({ hasText: chatText })).toBeVisible({
        timeout: 10_000,
      });
      await expect(pageB.getByTestId('chat-message').filter({ hasText: chatText })).toBeVisible({
        timeout: 10_000,
      });

      // 6. Prediction data consistency: both sessions see the same target/window.
      const stateFor = async (page: Page) => {
        const res = await page.request.get(`/api/matches/${DEMO}/predictions`);
        expect(res.status()).toBe(200);
        return (await res.json()) as {
          window: { open: boolean };
          target: { nextOver: number; inningsNumber: number } | null;
        };
      };
      let sameTarget = false;
      for (let i = 0; i < 10 && !sameTarget; i += 1) {
        const [a, b] = await Promise.all([stateFor(pageA), stateFor(pageB)]);
        sameTarget =
          a.window.open === b.window.open &&
          (a.target?.nextOver ?? null) === (b.target?.nextOver ?? null) &&
          (a.target?.inningsNumber ?? null) === (b.target?.inningsNumber ?? null);
        if (!sameTarget) await pageA.waitForTimeout(400);
      }
      expect(sameTarget, 'both fans see the same prediction target').toBe(true);

      // 7. Fan B disconnects. The match keeps running (balls + a chat message while offline).
      const seqBeforeOutage = (await matchOverview(pageA)).sequence;
      blocked = true;
      active?.drop();
      await expect(statusB).not.toHaveAttribute('data-status', 'live', { timeout: 15_000 });

      const offlineText = `Wf E posted while B was offline ${suffix}`;
      const posted = await pageA.request.post(`/api/matches/${DEMO}/chat`, {
        data: { message: offlineText },
      });
      expect(posted.status()).toBe(201);
      await expect(pageA.getByTestId('chat-message').filter({ hasText: offlineText })).toBeVisible({
        timeout: 10_000,
      });

      // 8. Allow the match to continue: at least two more deliveries are persisted.
      await expect
        .poll(async () => (await matchOverview(pageA)).sequence, {
          timeout: 25_000,
          intervals: [800],
        })
        .toBeGreaterThanOrEqual(seqBeforeOutage + 2);

      // 9. Fan B reconnects: the socket replays the missed balls and returns to LIVE.
      blocked = false;
      await expect(statusB).toHaveAttribute('data-status', 'live', { timeout: 40_000 });

      // 10. Missed-ball replay: B's scoreboard catches up to the persisted score.
      const latest = await matchOverview(pageB);
      const latestOvers = `${Math.floor(latest.legalBalls / 6)}.${latest.legalBalls % 6}`;
      await expect
        .poll(
          async () => (await pageB.getByTestId('live-overs').innerText()).includes(latestOvers),
          {
            timeout: 20_000,
            intervals: [500],
          },
        )
        .toBe(true);
      // Chat synchronisation: the message posted during the outage appears after reconnect.
      await expect(pageB.getByTestId('chat-message').filter({ hasText: offlineText })).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('Workflow F — admin controls the simulator (pause, status, step, resume) and a fan cannot', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const admin = provisionAdmin();
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    let pausedByTest = false;
    try {
      // 1–2. Log in as ADMIN and open the admin dashboard.
      await loginViaUi(adminPage, admin.email, admin.password);
      await expect(adminPage.getByText('Administrator').first()).toBeVisible({ timeout: 15_000 });
      await adminPage.getByRole('link', { name: 'Admin Dashboard' }).first().click();
      await expect(adminPage).toHaveURL(/\/admin$/);
      await expect(adminPage.getByRole('heading', { name: 'Admin Dashboard' })).toBeVisible();

      // 3. Inspect the simulator — real backend status and live operations health.
      await expect(adminPage.getByText('Match simulation controls')).toBeVisible();
      await expect(adminPage.getByText('Commentary job health')).toBeVisible();
      await expect(adminPage.getByText('System health')).toBeVisible();
      await expect(adminPage.getByText('AI provider')).toBeVisible();
      const runningBadge = adminPage.getByText('Running', { exact: true }).first();
      await expect(runningBadge).toBeVisible({ timeout: 15_000 });
      const lastSeqRow = adminPage.getByText('Last delivered sequence').locator('..');
      const seqTextBefore = await lastSeqRow.innerText();

      // 4–5. Pause the simulator and confirm the persisted status.
      pausedByTest = true;
      await adminPage.getByRole('button', { name: /^Pause$/ }).click();
      await expect(adminPage.getByText('Paused', { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      await expect.poll(async () => (await matchOverview(adminPage)).simulator?.paused).toBe(true);

      // 6. Resume.
      await adminPage.getByRole('button', { name: /^Resume$/ }).click();
      await expect(runningBadge).toBeVisible({ timeout: 15_000 });
      await expect.poll(async () => (await matchOverview(adminPage)).simulator?.paused).toBe(false);
      pausedByTest = false;

      // 7. Pause again and execute one manual step.
      pausedByTest = true;
      await adminPage.getByRole('button', { name: /^Pause$/ }).click();
      await expect(adminPage.getByText('Paused', { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      });
      const beforeStep = await matchOverview(adminPage);
      await adminPage.getByRole('button', { name: /^Step$/ }).click();
      await expect
        .poll(async () => (await matchOverview(adminPage)).sequence, { timeout: 15_000 })
        .toBe(beforeStep.sequence + 1);

      // 8. Verify the persisted ball exists in ball history.
      const afterStep = await matchOverview(adminPage);
      const ballsRes = await adminPage.request.get(
        `/api/matches/${DEMO}/balls?since=${beforeStep.sequence}&limit=10`,
      );
      expect(ballsRes.status()).toBe(200);
      const ballsBody = (await ballsRes.json()) as { balls: Array<{ sequence: number }> };
      expect(ballsBody.balls.some((b) => b.sequence === afterStep.sequence)).toBe(true);
      expect(seqTextBefore).toMatch(/#\d+/);

      // Resume so the always-running demo match continues.
      await adminPage.getByRole('button', { name: /^Resume$/ }).click();
      await expect(runningBadge).toBeVisible({ timeout: 15_000 });
      pausedByTest = false;

      // 9. A FAN cannot perform the same operations.
      const fanContext = await browser.newContext();
      try {
        const fanPage = await fanContext.newPage();
        await signupViaUi(fanPage, 'Workflow F Fan', `wf-f-fan-${uniqueSuffix()}@example.com`);
        // Admin actions are hidden from fans (no Admin Dashboard link).
        await expect(fanPage.getByRole('link', { name: 'Admin Dashboard' })).toHaveCount(0);
        // Direct navigation shows the forbidden state, not the dashboard.
        await fanPage.goto('/admin');
        await expect(fanPage.getByText("You don't have administrator access")).toBeVisible();
        await expect(fanPage.getByText('Match simulation controls')).toHaveCount(0);
        // Direct API calls are rejected server-side.
        for (const action of ['pause', 'step', 'resume'] as const) {
          const res = await fanPage.request.post(`/api/matches/${DEMO}/simulate`, {
            data: { action },
          });
          expect(res.status(), `FAN simulate ${action}`).toBe(403);
        }
        // The simulator was not affected by the fan's attempts.
        expect((await matchOverview(fanPage)).simulator?.paused).toBe(false);
      } finally {
        await fanContext.close();
      }
    } finally {
      if (pausedByTest) {
        // Safety net: never leave the shared demo simulator paused after a failure.
        await adminPage.request
          .post(`/api/matches/${DEMO}/simulate`, { data: { action: 'resume' } })
          .catch(() => undefined);
      }
      await adminContext.close();
    }
  });
});
