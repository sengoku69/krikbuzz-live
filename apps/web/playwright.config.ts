import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-level smoke tests. Expects the API (4000) and web (3000) servers to be
 * running (`npm run dev` or `npm run start`). Run with `npm run test:e2e`.
 *
 * CI runs with a single worker: several specs (live match scoreboard updates,
 * prediction scoring, reconnect, Workflow F's simulator pause/resume) observe
 * the same live demo match, so parallel spec files can interfere with each
 * other's timing on a slower runner. Locally the default worker count is used.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: process.env.CI ? 1 : undefined,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
