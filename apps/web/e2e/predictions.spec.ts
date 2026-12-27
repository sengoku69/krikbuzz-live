import { expect, test } from '@playwright/test';

test.describe('Krikbuzz Live — Phase 4 predictions and leaderboard', () => {
  test('anonymous visitors are prompted to log in to predict', async ({ page }) => {
    await page.goto('/predictions');
    await expect(page.getByRole('heading', { name: 'Call the over' })).toBeVisible();
    await expect(
      page.getByText('Log in to predict the runs scored in the next over'),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
  });

  test('a fan can predict the next over, the choice is saved and locked, and it is scored when the over ends', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const email = `pred-e2e-${Date.now()}@example.com`;
    const password = 'SecurePassword123';

    // Sign up a fresh fan.
    await page.goto('/signup');
    await page.getByLabel('Name').fill('Pred E2E');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('button', { name: /Create account/i }).click();
    await expect(page.getByText('Pred E2E').first()).toBeVisible({ timeout: 15_000 });

    // Open the Predictions page (the live demo match is selected automatically).
    await page.goto('/predictions');
    await expect(page.getByRole('heading', { name: 'Call the over' })).toBeVisible();
    await expect(page.getByTestId('prediction-saved')).toHaveCount(0, { timeout: 10_000 });

    // Choose a bucket and submit. The target over is shown as "Over N".
    // Retry a few times in case the target over starts between selecting and
    // submitting (the backend then rejects with PREDICTION_LOCKED and the
    // panel refreshes to the next over).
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
        await page.waitForTimeout(1500);
      }
    }
    await expect(saved).toContainText('Prediction saved');

    // Saved state: alternative selections disabled and the submit locked.
    await expect(page.getByRole('button', { name: /Prediction saved/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^0–5/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^11\+/ })).toBeDisabled();

    // The prediction appears in "Your predictions" as Pending.
    const history = page.getByRole('list').filter({ hasText: 'Innings' }).first();
    await expect(history.getByText('Pending').first()).toBeVisible();

    // Wait for the live simulator to complete that over → the prediction is scored.
    await expect
      .poll(
        async () => {
          const listText = await history.innerText();
          return /exact · \+10|adjacent · \+3|missed · \+0/i.test(listText);
        },
        { timeout: 70_000, intervals: [1000] },
      )
      .toBe(true);

    // Statistics updated from the scored prediction.
    await expect(page.getByText('Your statistics')).toBeVisible();
    await expect(page.getByText('Scored', { exact: true })).toBeVisible();
    await expect(page.getByText('Total points', { exact: true })).toBeVisible();
    await expect(page.getByText('Accuracy', { exact: true })).toBeVisible();

    // Leaderboard includes this fan with real points from the database.
    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Top predictors' })).toBeVisible();
    await expect(page.getByText('Pred E2E').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('leaderboard-row').first()).toBeVisible();
  });

  test('predictions and leaderboard pages fit mobile without horizontal overflow', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    for (const path of ['/predictions', '/leaderboard']) {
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
