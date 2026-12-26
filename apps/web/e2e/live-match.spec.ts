import { expect, test } from '@playwright/test';

test.describe('Krikbuzz Live — Phase 2 live demo match', () => {
  test('home page shows the live demo match with real score', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your match centre, live.' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Krikbuzz Live home/i }).first()).toBeVisible();
    await expect(page.getByText('Featured match')).toBeVisible();
    await expect(
      page.getByText('Mumbai Strikers vs Chennai Chargers — Demo Match').first(),
    ).toBeVisible();
    // Live match is shown with a real persisted score (not a placeholder).
    await expect(page.getByText('Live matches')).toBeVisible();
    const score = page.locator('.tabular.font-mono').first();
    await expect(score).toContainText('/');
  });

  test('match centre renders the live scoreboard, batters, bowler and timeline', async ({
    page,
  }) => {
    await page.goto('/matches/demo');
    await expect(page.getByRole('heading', { name: /Demo Match/i })).toBeVisible();
    await expect(page.getByTestId('live-score')).toBeVisible();
    await expect(page.getByTestId('live-overs')).toContainText('overs');
    await expect(page.getByText('Batters')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bowler' })).toBeVisible();
    await expect(page.getByText('Last six deliveries')).toBeVisible();
    await expect(page.getByText('Ball-by-ball timeline')).toBeVisible();
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
  });

  test('scoreboard updates when a new persisted ball arrives', async ({ page }) => {
    await page.goto('/matches/demo');
    await expect(page.getByTestId('live-score')).toBeVisible();

    const firstText = (await page.getByTestId('live-score').innerText()).trim();
    const firstOvers = (await page.getByTestId('live-overs').innerText()).trim();

    // The simulator produces a ball every ~3s; wait for the scoreboard to change.
    await expect
      .poll(
        async () => {
          const score = (await page.getByTestId('live-score').innerText()).trim();
          const overs = (await page.getByTestId('live-overs').innerText()).trim();
          return score !== firstText || overs !== firstOvers;
        },
        { timeout: 15_000, intervals: [500] },
      )
      .toBe(true);
  });

  test('ball history displays in correct order (newest first, no duplicates)', async ({ page }) => {
    await page.goto('/matches/demo');
    const timeline = page.getByRole('list', { name: 'Ball-by-ball timeline' });
    await expect(timeline).toBeVisible({ timeout: 10_000 });

    const items = timeline.locator('li');
    await expect.poll(async () => items.count(), { timeout: 10_000 }).toBeGreaterThan(0);

    const seqs = await timeline.locator('li p.tabular').allInnerTexts();
    const parsed = seqs
      .map((t) => /seq #(\d+)/.exec(t)?.[1])
      .filter((v): v is string => Boolean(v))
      .map(Number);
    expect(parsed.length).toBeGreaterThan(0);
    // Newest first: strictly decreasing sequence numbers, no duplicates.
    for (let i = 1; i < parsed.length; i += 1) {
      expect(parsed[i]!).toBeLessThan(parsed[i - 1]!);
    }
    expect(new Set(parsed).size).toBe(parsed.length);
  });

  test('mobile layout renders without horizontal overflow', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    for (const path of ['/', '/matches/demo', '/login', '/signup', '/predictions', '/admin']) {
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
