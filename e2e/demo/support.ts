import { expect, Page, test as base } from '@playwright/test';
import { signedIn } from '../../test-support/session';
import { NOW } from '../../test-support/fixed-clock.cjs';

/** The three seeded instances started by playwright.demo.config.ts. */
export const URLS = { demo: 'http://localhost:3110', empty: 'http://localhost:3111', outage: 'http://localhost:3112' };

export const PAGES = [
  { name: 'dashboard', path: '/', heading: 'Overview' },
  { name: 'domains', path: '/domains', heading: 'Domains' },
  { name: 'records', path: '/records', heading: 'DNS records' },
  { name: 'jobs', path: '/jobs', heading: 'DDNS jobs' },
  { name: 'agents', path: '/agents', heading: 'Remote agents' },
  { name: 'analytics', path: '/analytics', heading: 'Analytics' },
  { name: 'activity', path: '/activity', heading: 'Activity & logs' },
  { name: 'integrations', path: '/integrations', heading: 'Integrations' },
  { name: 'notifications', path: '/notifications', heading: 'Notifications' },
  { name: 'settings', path: '/settings', heading: 'Settings' },
  { name: 'settings_notifications', path: '/settings?tab=notifications', heading: 'Notifications' },
  { name: 'onboarding', path: '/onboarding', heading: 'Set up PulseDNS' },
];

/** Loaded data, fonts and layout; there is nothing to wait for by the clock. */
export async function settle(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.animate-shimmer')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

export async function visit(page: Page, path: string, theme?: 'dark' | 'light') {
  if (theme) await page.addInitScript((t) => localStorage.setItem('pulsedns_theme', t), theme);
  await page.goto(path);
  await settle(page);
}

export const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Freezes the browser at the moment the data was made for, and fails on errors nobody expected. */
export const test = base.extend<{ expectErrors: boolean; guard: void }>({
  expectErrors: [false, { option: true }],
  storageState: async ({}, use) => use(await signedIn()),
  guard: [
    async ({ page, expectErrors }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
      page.on('console', (m) => m.type() === 'error' && !expectErrors && problems.push(`console: ${m.text()}`));
      page.on('response', (r) => r.status() >= 400 && !expectErrors && problems.push(`${r.status()} ${r.url()}`));
      await page.clock.setFixedTime(NOW);
      await use();
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };
