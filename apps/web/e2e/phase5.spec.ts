import { expect, test } from '@playwright/test';

async function signupViaUi(page: import('@playwright/test').Page, name: string, email: string) {
  await page.goto('/signup');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('SecurePassword123');
  await page.getByLabel('Confirm password').fill('SecurePassword123');
  await page.getByRole('button', { name: /Create account/i }).click();
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });
}

test.describe('Krikbuzz Live — Phase 5 chat, moderation, commentary and Ask the Match', () => {
  test('a fan sends approved chat, gets moderation feedback for abuse, and receives realtime messages from another fan', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const stamp = Date.now();
    await signupViaUi(page, 'Chat Fan', `chat-e2e-${stamp}@example.com`);
    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: 'Match-day conversation' })).toBeVisible();
    await expect(page.locator('[data-testid="realtime-status"]').first()).toHaveAttribute(
      'data-status',
      'live',
      { timeout: 15_000 },
    );

    const input = page.getByRole('textbox', { name: 'Message' });
    const send = page.getByTestId('chat-send');

    // Approved message (unique per run so repeated e2e runs don't collide)
    const approvedText = `What a fantastic six ${stamp}!`;
    await input.fill(approvedText);
    await send.click();
    await expect(page.getByTestId('chat-message').filter({ hasText: approvedText })).toBeVisible({
      timeout: 10_000,
    });
    await expect(input).toHaveValue('');

    // Abusive message → 422 notice, never shown as an approved message
    const abusiveText = `You are an idiot ${stamp}`;
    await input.fill(abusiveText);
    await send.click();
    const notice = page.getByTestId('chat-notice');
    await expect(notice).toBeVisible({ timeout: 10_000 });
    await expect(notice).toHaveAttribute('data-code', 'MESSAGE_REJECTED');
    await expect(notice).toContainText('community guidelines');
    await expect(page.getByTestId('chat-message').filter({ hasText: abusiveText })).toHaveCount(0);
    // Input keeps the text so the fan can revise it.
    await expect(input).toHaveValue(abusiveText);
    await input.fill('');

    // Another fan posts via the API → appears in realtime over the shared WebSocket
    const other = await page.request.post('/api/auth/signup', {
      data: {
        name: 'Second Fan',
        email: `chat-e2e-b-${stamp}@example.com`,
        password: 'SecurePassword123',
      },
    });
    expect(other.status()).toBe(201);
    const otherToken = (await other.json()).token as string;
    const realtimeText = `Second Fan says hello ${stamp}!`;
    const posted = await page.request.post('/api/matches/demo/chat', {
      headers: { Authorization: `Bearer ${otherToken}` },
      data: { message: realtimeText },
    });
    expect(posted.status()).toBe(201);
    await expect(page.getByTestId('chat-message').filter({ hasText: realtimeText })).toBeVisible({
      timeout: 10_000,
    });
  });

  test('chat rate limit returns a clear notice and prevents posting', async ({ page }) => {
    test.setTimeout(90_000);
    const stamp = Date.now();
    await signupViaUi(page, 'Rate Fan', `rate-e2e-${stamp}@example.com`);
    await page.goto('/chat');
    await expect(page.locator('[data-testid="realtime-status"]').first()).toHaveAttribute(
      'data-status',
      'live',
      { timeout: 15_000 },
    );
    const input = page.getByRole('textbox', { name: 'Message' });
    const send = page.getByTestId('chat-send');

    for (let i = 0; i < 5; i += 1) {
      const text = `Rapid message ${stamp}-${i}`;
      await input.fill(text);
      await send.click();
      await expect(page.getByTestId('chat-message').filter({ hasText: text })).toBeVisible({
        timeout: 10_000,
      });
    }
    const overflowText = `Rapid message ${stamp}-5`;
    await input.fill(overflowText);
    await send.click();
    const notice = page.getByTestId('chat-notice');
    await expect(notice).toHaveAttribute('data-code', 'CHAT_RATE_LIMITED', { timeout: 10_000 });
    await expect(notice).toContainText('5 messages every 10 seconds');
    await expect(page.getByTestId('chat-message').filter({ hasText: overflowText })).toHaveCount(0);
  });

  test('Ask the Match returns grounded answers and declines unanswerable questions', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const stamp = Date.now();
    await signupViaUi(page, 'Ask Fan', `ask-e2e-${stamp}@example.com`);
    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();

    const input = page.getByLabel('Ask a question about the match');
    const send = page.getByTestId('ask-send');

    // Grounded question
    await input.fill('What is the current run rate?');
    await send.click();
    const answers = page.getByTestId('ask-answer');
    await expect(answers.first()).toBeVisible({ timeout: 15_000 });
    await expect(answers.first()).toContainText(/run rate/i);
    await expect(answers.first()).toContainText('From:');

    // Suggested question chip works too
    await expect(page.getByTestId('ask-suggestion').first()).toBeEnabled();
    await page.getByTestId('ask-suggestion').first().click();
    await expect(answers).toHaveCount(2, { timeout: 15_000 });

    // Unanswerable question → honest insufficient-data response
    await input.fill('What is the weather in Mumbai?');
    await send.click();
    await expect(answers).toHaveCount(3, { timeout: 15_000 });
    const last = answers.last();
    await expect(last).toContainText("I don't have enough information");
    await expect(last).toContainText('Insufficient data');

    // Question text is preserved on server errors is not tested here; error
    // states are covered by API contract tests (503/429).
  });

  test('AI commentary appears on the live match timeline for persisted balls', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/matches/demo');
    await expect(page.locator('[data-testid="realtime-status"]').first()).toHaveAttribute(
      'data-status',
      'live',
      { timeout: 15_000 },
    );
    const timeline = page.getByRole('list', { name: 'Ball-by-ball timeline' });
    await expect(timeline).toBeVisible({ timeout: 10_000 });
    // Commentary is generated asynchronously per ball and pushed over the socket.
    await expect
      .poll(async () => page.getByTestId('commentary-line').count(), {
        timeout: 30_000,
        intervals: [500],
      })
      .toBeGreaterThan(0);
    const line = page.getByTestId('commentary-line').first();
    await expect(line).toBeVisible();
    await expect(line).not.toContainText(/^\s*$/);
  });

  test('chat and Ask the Match pages fit mobile without horizontal overflow', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    for (const path of ['/chat', '/ask']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
    }
    await context.close();
  });
});
