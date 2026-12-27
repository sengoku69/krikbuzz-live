import { expect, test } from '@playwright/test';

test.describe('Krikbuzz Live smoke', () => {
  test('home page loads with the brand and match sections', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Your match centre, live.' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Krikbuzz Live home/i }).first()).toBeVisible();
    await expect(page.getByText('Featured match')).toBeVisible();
    await expect(page.getByText('Live matches')).toBeVisible();
  });

  test('signup, login and logout flow works against the API', async ({ page }) => {
    const email = `e2e-${Date.now()}@example.com`;
    const password = 'SecurePassword123';

    // Sign up
    await page.goto('/signup');
    await page.getByLabel('Name').fill('E2E Fan');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('button', { name: /Create account/i }).click();

    // Redirected home and authenticated in the header
    await expect(page.getByText('E2E Fan').first()).toBeVisible({ timeout: 15_000 });

    // Log out
    await page
      .getByRole('button', { name: /Log out/i })
      .first()
      .click();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible({
      timeout: 15_000,
    });

    // Log back in
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: /^Log in$/ }).click();
    await expect(page.getByText('E2E Fan').first()).toBeVisible({ timeout: 15_000 });
  });

  test('invalid login shows an error message', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('nobody@example.com');
    await page.getByLabel('Password', { exact: true }).fill('WrongPassword123');
    await page.getByRole('button', { name: /^Log in$/ }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      'Invalid email or password',
    );
  });

  test('match centre and future-feature pages render their coming-soon states', async ({
    page,
  }) => {
    await page.goto('/matches/demo');
    await expect(page.getByRole('heading', { name: /Demo Match/i })).toBeVisible();
    await expect(page.getByText('Live Match Centre').first()).toBeVisible();

    await page.goto('/predictions');
    await expect(page.getByRole('heading', { name: 'Call the over' })).toBeVisible();
    await expect(page.getByText('How scoring works')).toBeVisible();

    await page.goto('/leaderboard');
    await expect(page.getByRole('heading', { name: 'Top predictors' })).toBeVisible();

    await page.goto('/chat');
    await expect(page.getByRole('heading', { name: 'Match-day conversation' })).toBeVisible();

    await page.goto('/ask');
    await expect(page.getByRole('heading', { name: 'Ask the Match', exact: true })).toBeVisible();
  });

  test('non-admin users cannot see admin controls', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByText('Administrator access required')).toBeVisible();
  });
});
