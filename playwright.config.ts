import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The suite runs the production build on its own port and database, with every external service
// replaced by test-support/stub-services.cjs. It never touches a running instance or real DNS.
const PORT = 3100;
const STUB_PORT = 4010;
const DATABASE_URL = `file:${path.resolve(__dirname, 'prisma', 'e2e.db')}`;

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/screenshots.spec.ts', // rewrites tracked images; run with `npm run screenshots`
  timeout: 30000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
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
        ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
        ENABLE_WORKER: 'true',
        STUB_URL: `http://127.0.0.1:${STUB_PORT}`,
        NODE_OPTIONS: '--require ./test-support/reroute-fetch.cjs',
      },
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
