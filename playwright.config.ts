import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { SERVER_SECRETS } from './test-support/session';

// The suite runs the production build on its own port and database, with every external service
// replaced by test-support/stub-services.cjs. It never touches a running instance or real DNS.
// Tests share one instance, so they run one by one. To run projects at the same time, start each in
// its own process with a different E2E_SLOT: every slot has its own ports and database.
const SLOT = Number(process.env.E2E_SLOT ?? 0);
const PORT = 3100 + SLOT;
const STUB_PORT = 4010 + SLOT;
const DATABASE_URL = `file:${path.resolve(__dirname, 'prisma', SLOT ? `e2e-${SLOT}.db` : 'e2e.db')}`;

export default defineConfig({
  testDir: './e2e',
  testIgnore: 'demo/**', // read-only suites with their own servers: playwright.demo.config.ts
  timeout: 30000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'en-US',
    timezoneId: 'UTC',
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'Desktop Chrome',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'Mobile Chrome',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
    // Other engines run the tests of the core flows. The mobile projects are emulation, not devices.
    { name: 'Firefox', grep: /@critical/, use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
    { name: 'WebKit', grep: /@critical/, use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
    { name: 'Mobile Safari', grep: /@critical/, use: { ...devices['iPhone 14'] } },
  ],
  webServer: [
    {
      command: 'node test-support/stub-services.cjs',
      url: `http://127.0.0.1:${STUB_PORT}/__health`,
      env: { STUB_PORT: String(STUB_PORT) },
      reuseExistingServer: false,
    },
    {
      command: 'node scripts/migrate.js && npm run start',
      url: `http://localhost:${PORT}/api/health`,
      env: {
        PORT: String(PORT),
        DATABASE_URL,
        ...SERVER_SECRETS,
        ENABLE_WORKER: 'true',
        STUB_URL: `http://127.0.0.1:${STUB_PORT}`,
        NODE_OPTIONS: '--require ./test-support/reroute-fetch.cjs',
      },
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
