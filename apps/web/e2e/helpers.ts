import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

export const TEST_PASSWORD = 'SecurePassword123';

/** Unique per-run suffix so repeated runs never collide on emails or message text. */
export function uniqueSuffix(): string {
  return `${Date.now()}-${randomBytes(3).toString('hex')}`;
}

/** Registers a fresh fan through the real signup form and waits for the session. */
export async function signupViaUi(page: Page, name: string, email: string): Promise<void> {
  await page.goto('/signup');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
  await page.getByLabel('Confirm password').fill(TEST_PASSWORD);
  await page.getByRole('button', { name: /Create account/i }).click();
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });
}

/**
 * Provisions a throwaway ADMIN account through the real seed script
 * (`npm run db:seed` reads ADMIN_EMAIL / ADMIN_PASSWORD from the process env,
 * which take precedence over `.env`). The password is random per run and is
 * never written to disk or the repository.
 */
export function provisionAdmin(): { email: string; password: string } {
  const email = `e2e-admin-${uniqueSuffix()}@example.com`;
  const password = randomBytes(18).toString('base64url');
  const repoRoot = path.resolve(__dirname, '../../..');
  execFileSync('npm', ['run', 'db:seed'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      ADMIN_EMAIL: email,
      ADMIN_PASSWORD: password,
      ADMIN_NAME: 'E2E Admin',
    },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  return { email, password };
}

/** Logs in through the real login form using a fan's email/password. */
export async function loginViaUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^Log in$/ }).click();
}
