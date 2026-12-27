import { expect, test } from '@playwright/test';
import { signupViaUi, uniqueSuffix } from './helpers';

/**
 * Phase 7 browser coverage: profile & account info, notification preferences
 * (opt-in only), PWA manifest + offline fallback, Voice Ask the Match controls
 * and the AI innings summary panel states.
 *
 * Runs against the production build (`next start`) so the service worker
 * registration path is exercised too.
 */
test.describe('Krikbuzz Live — Phase 7 profile, PWA, voice and notifications', () => {
  test('profile page shows account info, updates the display name and persists notification preferences', async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `Profile Fan ${suffix}`;
    await signupViaUi(page, name, `p7-profile-${suffix}@example.com`);

    await page.goto('/profile');
    await expect(page.getByTestId('profile-view')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Your profile' })).toBeVisible();
    await expect(page.getByLabel('Display name')).toHaveValue(name);
    await expect(page.getByText('Your activity')).toBeVisible();
    await expect(page.getByTestId('notification-preferences')).toBeVisible();

    // Update the display name; the header reflects the new name without reload.
    const newName = `Renamed ${suffix}`;
    await page.getByLabel('Display name').fill(newName);
    await page.getByRole('button', { name: /Save name/i }).click();
    await expect(page.getByText('Profile updated').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(newName).first()).toBeVisible({ timeout: 10_000 });

    // Toggle a notification preference → persisted server-side.
    const wicketsSwitch = page.locator('#pref-wickets');
    await expect(wicketsSwitch).toHaveAttribute('aria-checked', 'true');
    await wicketsSwitch.click();
    await expect(wicketsSwitch).toHaveAttribute('aria-checked', 'false', { timeout: 10_000 });

    // Reload: the preference and the name are still there.
    await page.reload();
    await expect(page.getByLabel('Display name')).toHaveValue(newName, { timeout: 15_000 });
    await expect(page.locator('#pref-wickets')).toHaveAttribute('aria-checked', 'false');

    // The API confirms the persisted preference.
    const res = await page.request.get('/api/push/preferences');
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { preferences: { wickets: boolean } };
    expect(body.preferences.wickets).toBe(false);
  });

  test('notifications are opt-in only: permission is never requested on load and unsupported/not-configured states are honest', async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    await signupViaUi(page, `Notif Fan ${suffix}`, `p7-notif-${suffix}@example.com`);
    await page.addInitScript(() => {
      // Track whether anything tries to request notification permission automatically.
      (window as unknown as { __permissionRequests: number }).__permissionRequests = 0;
      if ('Notification' in window) {
        const original = Notification.requestPermission?.bind(Notification);
        Notification.requestPermission = (...args) => {
          (window as unknown as { __permissionRequests: number }).__permissionRequests += 1;
          return original ? original(...args) : Promise.resolve('default');
        };
      }
    });
    await page.goto('/profile');
    await expect(page.getByTestId('notification-preferences')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(800);
    const requests = await page.evaluate(
      () => (window as unknown as { __permissionRequests: number }).__permissionRequests,
    );
    expect(requests).toBe(0);

    // The server has no VAPID keys configured in the test environment, so the
    // UI must say so honestly rather than showing a broken Enable button.
    const config = await page.request.get('/api/push/config');
    const configBody = (await config.json()) as { enabled: boolean };
    if (!configBody.enabled) {
      await expect(page.getByTestId('push-support-message')).toContainText(
        'not configured on this server',
      );
      await expect(page.getByTestId('push-enable')).toHaveCount(0);
    }
  });

  test('serves the PWA manifest, icons and offline fallback', async ({ page, request }) => {
    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.status()).toBe(200);
    const body = (await manifest.json()) as {
      name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(body.name).toContain('Krikbuzz Live');
    expect(body.display).toBe('standalone');
    expect(body.start_url).toBe('/');
    expect(body.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(body.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    for (const icon of [
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/icon-maskable-512.png',
    ]) {
      const res = await request.get(icon);
      expect(res.status(), icon).toBe(200);
      expect(res.headers()['content-type']).toContain('image/png');
    }

    // Service worker is served with the right headers and is never stale-cached.
    const sw = await request.get('/sw.js');
    expect(sw.status()).toBe(200);
    expect(sw.headers()['cache-control']).toContain('no-cache');
    expect(sw.headers()['service-worker-allowed']).toBe('/');

    // Document metadata links the manifest and icons.
    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );

    // Offline fallback page renders an honest message and never shows cached scores.
    await page.goto('/offline');
    await expect(page.getByTestId('offline-card')).toBeVisible();
    await expect(page.getByText(/Cached scores are never shown as live/i)).toBeVisible();
  });

  test('registers the service worker in the production build', async ({ page }) => {
    await page.goto('/');
    const registered = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(registered).toBe(true);
  });

  test('Voice Ask the Match: microphone button is present, unsupported browsers degrade to text input', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const suffix = uniqueSuffix();
    await signupViaUi(page, `Voice Fan ${suffix}`, `p7-voice-${suffix}@example.com`);

    // Simulate a browser without the Web Speech API.
    await page.addInitScript(() => {
      // @ts-expect-error deliberately remove the API for this test
      delete window.SpeechRecognition;
      // @ts-expect-error deliberately remove the API for this test
      delete window.webkitSpeechRecognition;
    });
    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();
    await expect(page.getByTestId('ask-voice')).toBeVisible();
    await expect(page.getByTestId('ask-voice')).toBeDisabled();
    await expect(page.getByTestId('ask-voice-unsupported')).toContainText(
      'not supported in this browser',
    );

    // Text input still works and returns the same grounded answer.
    const input = page.getByLabel('Ask a question about the match');
    await input.fill('What is the current run rate?');
    await page.getByTestId('ask-send').click();
    await expect(page.getByTestId('ask-answer').first()).toContainText(/run rate/i, {
      timeout: 15_000,
    });
    await expect(page.getByTestId('ask-answer').first()).toContainText('From:');
  });

  test('Voice Ask the Match: a supported browser submits the recognised transcript through the grounded API', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const suffix = uniqueSuffix();
    await signupViaUi(page, `Voice Mock ${suffix}`, `p7-voice-mock-${suffix}@example.com`);

    // Provide a fake SpeechRecognition implementation that returns a fixed transcript.
    await page.addInitScript(() => {
      class FakeRecognition {
        lang = '';
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        onresult: ((event: unknown) => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        onstart: (() => void) | null = null;
        start() {
          this.onstart?.();
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: [
                Object.assign([{ transcript: 'Who is the top scorer?', confidence: 0.98 }], {
                  isFinal: true,
                }),
              ],
            });
            this.onend?.();
          }, 50);
        }
        stop() {
          this.onend?.();
        }
        abort() {}
      }
      // @ts-expect-error test double
      window.SpeechRecognition = FakeRecognition;
      // @ts-expect-error test double
      window.webkitSpeechRecognition = FakeRecognition;
      // Disable speech synthesis so the test stays silent.
      Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
    });
    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();
    const voiceButton = page.getByTestId('ask-voice');
    await expect(voiceButton).toBeEnabled({ timeout: 15_000 });
    await voiceButton.click();
    // The transcript is submitted to POST /api/matches/:id/ask and rendered as a grounded answer.
    await expect(page.getByTestId('ask-question').first()).toContainText('Who is the top scorer?', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('ask-answer').first()).toContainText('From:', {
      timeout: 15_000,
    });
  });

  test('AI innings summary panel is labelled AI-generated and shows verified stats separately', async ({
    page,
  }) => {
    // Read the live match so the mocked summary targets the real current
    // cycle + innings id (the panel joins the summary to the innings stats).
    const matchRes = await page.request.get('/api/matches/demo');
    const matchBody = (await matchRes.json()) as {
      match: { cycleNumber: number; innings: Array<{ id: string; inningsNumber: number }> };
    };
    const cycle = matchBody.match.cycleNumber;
    const innings = matchBody.match.innings[0];
    expect(innings).toBeTruthy();

    // Intercept the summaries endpoint so the test is deterministic regardless
    // of live innings timing; the panel is exercised with a completed innings.
    await page.route('**/api/matches/demo/summaries*', (route) => {
      const url = new URL(route.request().url());
      const requestedCycle = Number(url.searchParams.get('cycle') ?? String(cycle));
      if (requestedCycle === cycle) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            matchId: 'demo',
            cycleNumber: cycle,
            aiConfigured: true,
            summaries: [
              {
                id: 'sum-1',
                matchId: 'demo',
                inningsId: innings!.id,
                cycleNumber: cycle,
                inningsNumber: innings!.inningsNumber,
                status: 'COMPLETED',
                summary: 'Mumbai Strikers posted 162/6 in 20 overs, led by Arjun Deshmukh with 64.',
                provider: 'mock',
                model: 'mock-rules-v1',
                generatedAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
              },
            ],
          }),
        });
      }
      return route.continue();
    });

    await page.goto('/matches/demo');
    const panel = page.getByTestId('innings-summaries-panel');
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await expect(panel.getByText('AI-generated').first()).toBeVisible();
    const block = page.getByTestId('innings-summary').first();
    await expect(block).toHaveAttribute('data-status', 'COMPLETED');
    await expect(page.getByTestId('innings-summary-text').first()).toContainText('Arjun Deshmukh');
    // Verified statistics are rendered in their own block, separate from the AI text.
    await expect(page.getByTestId('innings-summary-stats').first()).toContainText('Run rate');
  });

  test('mobile: profile, offline and voice controls fit without horizontal overflow', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const suffix = uniqueSuffix();
    // Register via the API so the session cookie is set without relying on the
    // mobile header (which intentionally hides the user name at narrow widths).
    const signup = await page.request.post('/api/auth/signup', {
      data: {
        name: `Mobile Fan ${suffix}`,
        email: `p7-mobile-${suffix}@example.com`,
        password: 'SecurePassword123',
      },
    });
    expect(signup.status()).toBe(201);
    for (const path of ['/profile', '/offline', '/ask']) {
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
