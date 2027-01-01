import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { SERVER_SECRETS } from './test-support/session';

/**
 * Suites that only read: layout, accessibility, visual regression and the README images. They run
 * the production build (`npm run build` first) on three seeded databases with a frozen clock and
 * the scheduler off, so every run shows the same screens and the tests can run in parallel.
 */
const STUB_PORT = 4020;
// A new folder per run; workers load this file too and must see the same one
const DB_DIR = (process.env.DEMO_DB_DIR ??= fs.mkdtempSync(path.join(os.tmpdir(), 'pulsedns-demo-')));
const server = (variant: 'demo' | 'empty' | 'outage', port: number) => {
  const file = path.join(DB_DIR, `${variant}.db`);
  return {
    command: `node scripts/migrate.js && node test-support/seed-demo.cjs ${variant} && npm run start`,
    url: `http://localhost:${port}/api/health`,
    env: {
      PORT: String(port),
      DATABASE_URL: `file:${file}`,
      ...SERVER_SECRETS,
      ENABLE_WORKER: 'false',
      FREEZE_CLOCK: 'true',
      TZ: 'UTC',
      STUB_URL: `http://127.0.0.1:${STUB_PORT}`,
      NODE_OPTIONS: '--require ./test-support/fixed-clock.cjs --require ./test-support/reroute-fetch.cjs',
    },
    reuseExistingServer: !!process.env.REUSE_DEMO,
    timeout: 90_000,
  };
};

export default defineConfig({
  testDir: './e2e/demo',
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : 'list',
  // One set of baselines, made in the Playwright container; see docs/UI-TESTING.md
  snapshotPathTemplate: 'e2e/demo/baselines/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled' } },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:3110',
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium' }],
  webServer: [
    {
      command: 'node test-support/stub-services.cjs',
      url: `http://127.0.0.1:${STUB_PORT}/__health`,
      env: { STUB_PORT: String(STUB_PORT) },
      reuseExistingServer: !!process.env.REUSE_DEMO,
    },
    server('demo', 3110),
    server('empty', 3111),
    server('outage', 3112),
  ],
});
