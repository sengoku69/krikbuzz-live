import { expect, test } from '@playwright/test';

/**
 * Visual regression tests for deterministic screens (no live data) — auth
 * forms and anonymous empty/forbidden states — at desktop and mobile widths.
 * Baselines live in `apps/web/e2e/visual.spec.ts-snapshots/` and are refreshed
 * with `npx playwright test e2e/visual.spec.ts --update-snapshots`.
 */
const SHOT = { maxDiffPixelRatio: 0.02, animations: 'disabled', fullPage: true } as const;

test.describe('Krikbuzz Live — visual regression (static screens)', () => {
  test('login page — desktop 1440×900', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page).toHaveScreenshot('login-1440x900.png', SHOT);
  });

  test('login page — mobile 390×844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page).toHaveScreenshot('login-390x844.png', SHOT);
  });

  test('signup page — desktop 1440×900', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/signup');
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await expect(page).toHaveScreenshot('signup-1440x900.png', SHOT);
  });

  test('admin dashboard forbidden state for anonymous visitors — 1366×768', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/admin');
    await expect(page.getByText('Administrator access required')).toBeVisible();
    await expect(page).toHaveScreenshot('admin-required-1366x768.png', SHOT);
  });

  test('Ask the Match anonymous empty state — desktop 1440×900', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();
    await expect(page.getByText('Log in to ask the Match')).toBeVisible();
    await expect(page).toHaveScreenshot('ask-anonymous-1440x900.png', {
      ...SHOT,
      // Suggested-question chips depend on live match timing only in their
      // wording; mask the suggestions panel to keep this check deterministic.
      mask: [page.locator('[data-testid="ask-suggestion"]')],
    });
  });
});
