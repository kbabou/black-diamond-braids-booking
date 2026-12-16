import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    timezoneId: 'America/New_York',
  },
  webServer: {
    command: 'node -e "require(\'fs\').mkdirSync(\'.tmp\', { recursive: true })" && npm run dev',
    url: 'http://127.0.0.1:3100',
    reuseExistingServer: false,
    env: {
      NODE_ENV: 'development',
      E2E_TEST_MODE: '1',
      DB_PATH: path.join(os.tmpdir(), 'black-diamond-braids-playwright-e2e.db'),
      DISABLE_HMR: 'true',
      PORT: '3100',
      APP_URL: 'http://127.0.0.1:3100',
      JWT_SECRET: 'playwright-e2e-secret',
      ADMIN_EMAILS: 'admin@example.com',
    },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
    },
  ],
});
