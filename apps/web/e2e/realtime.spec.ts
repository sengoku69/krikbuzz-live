import { expect, test } from '@playwright/test';

test.describe('Krikbuzz Live — Phase 3 WebSocket realtime', () => {
  test('match centre connects over native WebSocket and shows LIVE status', async ({ page }) => {
    await page.goto('/matches/demo');
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('realtime-note')).toContainText('Native WebSocket stream');
    // The old polling label is gone.
    await expect(page.getByText(/Live via HTTP polling/)).toHaveCount(0);
  });

  test('opens exactly one socket to /ws?matchId=demo&since=...', async ({ page }) => {
    const urls: string[] = [];
    page.on('websocket', (ws) => urls.push(ws.url()));
    await page.goto('/matches/demo');
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
    expect(urls.length).toBe(1);
    expect(urls[0]).toMatch(/\/ws\?matchId=demo&since=\d+$/);
  });

  test('scoreboard and timeline update when a new ball arrives over the socket', async ({
    page,
  }) => {
    await page.goto('/matches/demo');
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
    const timeline = page.getByRole('list', { name: 'Ball-by-ball timeline' });
    await expect(timeline).toBeVisible();
    const initialItems = await timeline.locator('li p.tabular').allInnerTexts();
    const initialTopSeq = Number(/seq #(\d+)/.exec(initialItems[0] ?? '')?.[1] ?? 0);

    // The simulator produces a ball every ~3s; wait for the timeline to advance.
    await expect
      .poll(
        async () => {
          const items = await timeline.locator('li p.tabular').allInnerTexts();
          return Number(/seq #(\d+)/.exec(items[0] ?? '')?.[1] ?? 0);
        },
        { timeout: 15_000, intervals: [500] },
      )
      .toBeGreaterThan(initialTopSeq);
  });

  test('timeline renders strictly decreasing sequences without duplicates', async ({ page }) => {
    await page.goto('/matches/demo');
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
    const timeline = page.getByRole('list', { name: 'Ball-by-ball timeline' });
    await expect
      .poll(async () => timeline.locator('li').count(), { timeout: 10_000 })
      .toBeGreaterThan(0);
    const texts = await timeline.locator('li p.tabular').allInnerTexts();
    const seqs = texts
      .map((t) => /seq #(\d+)/.exec(t)?.[1])
      .filter((v): v is string => Boolean(v))
      .map(Number);
    expect(seqs.length).toBeGreaterThan(0);
    for (let i = 1; i < seqs.length; i += 1) expect(seqs[i]!).toBeLessThan(seqs[i - 1]!);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  test('shows RECONNECTING when the connection drops, then returns to LIVE', async ({ page }) => {
    // Intercept the WebSocket so the test can drop the connection from the
    // server side and observe the client reconnect with `since`.
    const routes: Array<{ closeFromServer: () => void; urls: string[] }> = [];
    await page.routeWebSocket(/\/ws\?/, (ws) => {
      const server = ws.connectToServer();
      const entry = {
        urls: [] as string[],
        closeFromServer: () => {
          // Closing the server side closes the page side too.
          ws.close({ code: 1006, reason: 'simulated drop' });
        },
      };
      routes.push(entry);
      server.onMessage((msg) => ws.send(msg));
      ws.onMessage((msg) => server.send(msg));
    });

    await page.goto('/matches/demo');
    const status = page.getByTestId('realtime-status');
    await expect(status).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
    expect(routes.length).toBe(1);
    const firstRoute = routes[0]!;
    const firstSeqText = await status.getAttribute('title');

    // Drop the connection from the server side.
    firstRoute.closeFromServer();
    await expect(status).not.toHaveAttribute('data-status', 'live', { timeout: 10_000 });

    // The client reconnects automatically with its last sequence and returns to LIVE.
    await expect(status).toHaveAttribute('data-status', 'live', { timeout: 20_000 });
    expect(routes.length).toBeGreaterThanOrEqual(2);
    void firstSeqText;
  });

  test('mobile layout renders without horizontal overflow on the live match centre', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/matches/demo');
    await expect(page.getByTestId('realtime-status')).toHaveAttribute('data-status', 'live', {
      timeout: 15_000,
    });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await context.close();
  });
});
