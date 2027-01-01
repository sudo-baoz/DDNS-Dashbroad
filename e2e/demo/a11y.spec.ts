import AxeBuilder from '@axe-core/playwright';
import { Page } from '@playwright/test';
import { expect, PAGES, test, URLS, visit } from './support';

const violations = async (page: Page) => {
  const { violations: found } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  return found.map((v) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.failureSummary?.split('\n')[1]?.trim()}`).join(' | ')}`);
};

for (const theme of ['dark', 'light'] as const) {
  for (const { name, path } of [
    ...PAGES.filter((p) => p.name !== 'settings_notifications'),
    { name: 'outage', path: URLS.outage },
    { name: 'empty dashboard', path: URLS.empty },
    { name: 'privacy settings', path: '/settings?tab=privacy' },
    { name: 'create job', path: '/jobs?new=1' },
    { name: 'create record', path: '/records?new=1' },
    { name: 'job details', path: '/jobs?job=demo-job-1' },
    { name: 'agent details', path: '/agents?agent=demo-agent-branch' },
    { name: 'event details', path: '/activity?view=timeline' },
  ]) {
    test(`${name}, ${theme}`, async ({ page }) => {
      await visit(page, path, theme);
      expect(await violations(page)).toEqual([]);
    });
  }
}

test.describe('without a session', () => {
  test.use({ expectErrors: true }); // the page asks whether a session exists
  for (const theme of ['dark', 'light'] as const) {
    test(`sign in, ${theme}`, async ({ page, context }) => {
      await context.clearCookies();
      await visit(page, '/login', theme);
      expect(await violations(page)).toEqual([]);
    });
  }
});

test('menus and the command palette', async ({ page }) => {
  await visit(page, '/');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('option').first()).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const { name, path } of PAGES.filter((p) => p.name !== 'settings_notifications')) {
    test(`${name}, phone`, async ({ page }) => {
      await visit(page, path);
      expect(await violations(page)).toEqual([]);
    });
  }
});
