import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    timezoneId: 'America/New_York',
  },
  webServer: {
    command: 'mkdir -p .tmp && npm run dev',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    env: {
      NODE_ENV: 'development',
      E2E_TEST_MODE: '1',
      DB_PATH: '.tmp/playwright-e2e.db',
      APP_URL: 'http://127.0.0.1:3000',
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
