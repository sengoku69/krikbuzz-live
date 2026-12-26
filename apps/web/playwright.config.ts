import { defineConfig, devices } from '@playwright/test';

/**
 * Browser-level smoke tests. Expects the API (4000) and web (3000) servers to be
 * running (`npm run dev` or `npm run start`). Run with `npm run test:e2e`.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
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
