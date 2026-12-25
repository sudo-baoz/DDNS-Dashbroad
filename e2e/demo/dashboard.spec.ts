import { Page } from '@playwright/test';
import { expect, settle, test, URLS, visit } from './support';

const figure = (page: Page, label: string) => page.getByRole('region', { name: 'Key figures' }).getByRole('listitem').filter({ hasText: label });
/** Changes what the statistics endpoint answers, to show states that are hard to reach. */
const patchStats = (page: Page, change: (stats: any) => void) =>
  page.route('**/api/dashboard/stats', async (route) => {
    const res = await route.fetch();
    const stats = await res.json();
    change(stats);
    await route.fulfill({ response: res, json: stats });
  });

test('DASH-01/13: without data it explains what to set up instead of drawing empty charts', async ({ page }) => {
  await visit(page, URLS.empty);
  await expect(page.getByRole('heading', { name: 'Setup required' })).toBeVisible();
  await expect(page.getByText('0 of 6 steps done')).toBeVisible();
  await expect(page.getByText('No runs in this period')).toBeVisible();
  await expect(figure(page, 'Success rate')).toContainText('—');
  await expect(page.getByRole('heading', { name: 'Update path' })).toHaveCount(0);
});

test('DASH-02/05/07: figures, health and the offline agent match the data', async ({ page, request }) => {
  await visit(page, '/');
  const { metrics } = await (await request.get('/api/dashboard/stats')).json();
  await expect(figure(page, 'DNS records')).toContainText(`${metrics.totalRecords}`);
  await expect(figure(page, 'Active jobs')).toContainText('7');
  await expect(figure(page, 'Remote agents')).toContainText('1/3');
  await expect(page.getByRole('heading', { name: 'Degraded' })).toBeVisible();
  await expect(page.getByText('Agent cabin-pi is offline')).toBeVisible();
});

test('DASH-03/06/15: an outage lists its causes, and each one leads to the place to fix it', async ({ page }) => {
  await visit(page, URLS.outage);
  await expect(page.getByRole('heading', { name: 'Partial outage' })).toBeVisible();
  await expect(page.getByText('Home lab is disconnected')).toBeVisible();
  await page.getByRole('button', { name: /Show \d+ more/ }).click();
  await expect(page.getByText('Home server is failing')).toBeVisible();
  await page.getByRole('link', { name: 'View job' }).first().click();
  await expect(page).toHaveURL(/\/jobs\?job=/);
  await expect(page.getByRole('dialog')).toContainText('aborted due to timeout');
  await page.goto(URLS.outage);
  await page.getByRole('link', { name: 'Check connection' }).click();
  await expect(page).toHaveURL(/\/integrations$/);
});

test('DASH-04: a stopped scheduler is the first thing shown', async ({ page }) => {
  await patchStats(page, (s) => {
    s.metrics.workerStatus = 'idle';
    s.health = { status: 'OFFLINE', summary: 'Automatic updates are stopped.', issues: [{ id: 'worker', severity: 'critical', title: 'Scheduler is not running', description: 'No heartbeat.', at: null, href: '/settings?tab=system', action: 'Open system health' }] };
  });
  await visit(page, '/');
  await expect(page.getByRole('heading', { name: 'Offline' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Scheduler stopped/ })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Open system health' }).click();
  await expect(page).toHaveURL('/settings?tab=system');
});

test('DASH-08/09/10: addresses are copied, and hidden everywhere in privacy mode', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await visit(page, '/');
  for (const [version, ip] of [['IPv4', '192.0.2.10'], ['IPv6', '2001:db8::10']]) {
    await page.getByRole('button', { name: `Copy ${version} address` }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(ip);
  }

  await page.getByRole('button', { name: 'Turn on privacy mode' }).click();
  const shown = () => page.evaluate(() => document.body.innerText + [...document.querySelectorAll('[title],[aria-label]')].map((e) => `${e.getAttribute('title')} ${e.getAttribute('aria-label')}`).join(' '));
  for (const path of ['/', '/records', '/jobs', '/agents', '/activity', '/jobs?job=demo-job-1', '/agents?agent=demo-agent-branch', '/records?record=demo-record-1', '/analytics', '/domains']) {
    await visit(page, path);
    const text = await shown();
    expect(text, path).not.toMatch(/192\.0\.2\.|198\.51\.100\.|203\.0\.113\./);
    expect(text, path).not.toMatch(/2001:db8/);
  }
});

test.describe('errors', () => {
  test.use({ expectErrors: true });

  test('DASH-11/18: a failed refresh keeps the last data on screen, and recovers', async ({ page }) => {
    await visit(page, '/');
    let down = true;
    await page.route('**/api/dashboard/stats', (route) => (down ? route.abort() : route.continue()));
    await page.getByRole('button', { name: 'Refresh data' }).click();
    await expect(page.getByText('PulseDNS is not answering.')).toBeVisible({ timeout: 20_000 });
    await expect(figure(page, 'DNS records')).toContainText('12');
    down = false;
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('PulseDNS is not answering.')).toBeHidden();
  });

  test('UX-14/17: a page that cannot load says why and offers a retry', async ({ page }) => {
    let down = true;
    await page.route('**/api/jobs', (route) => (down ? route.fulfill({ status: 500, json: { error: 'Database is locked' } }) : route.continue()));
    await page.goto('/jobs');
    await expect(page.getByText('Could not load jobs')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Database is locked')).toBeVisible();
    down = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('article', { name: 'Home server', exact: true })).toBeVisible();
  });

  test('UX-17: losing the network is announced and clears by itself', async ({ page, context }) => {
    await visit(page, '/');
    await context.setOffline(true);
    await expect(page.getByText('You are offline.')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText('You are offline.')).toBeHidden();
  });
});

test('DASH-12: the chart follows the chosen period, and its table has the same numbers', async ({ page, request }) => {
  await visit(page, '/');
  const chart = page.getByRole('slider', { name: 'Runs over time' });
  await expect(chart).toHaveAttribute('aria-valuemax', '24');
  await page.getByText('30d', { exact: true }).click();
  await expect(chart).toHaveAttribute('aria-valuemax', '30');
  await chart.focus();
  await page.keyboard.press('Home');
  await expect(chart).toHaveAttribute('aria-valuenow', '1');

  await page.getByRole('button', { name: 'Show table' }).click();
  const cells = await page.getByRole('region', { name: 'Runs over time, table' }).locator('tbody tr td:nth-child(2)').allInnerTexts();
  const { totals } = await (await request.get('/api/analytics?range=30d')).json();
  expect(cells.reduce((n, c) => n + Number(c.replace(/,/g, '')), 0)).toBe(totals.noChange);
});

test('DASH-14: every step of the update path opens its details', async ({ page }) => {
  await visit(page, '/');
  const diagram = page.getByRole('group', { name: 'Update path diagram' });
  await diagram.getByRole('button', { name: /^cabin-pi.*Offline/ }).click();
  const drawer = page.getByRole('dialog', { name: 'cabin-pi' });
  await expect(drawer).toContainText('Cabin camera');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await page.getByRole('button', { name: 'Show as list' }).click();
  await expect(page.getByRole('list', { name: 'Update paths' })).toBeVisible();
  await expect(diagram).toBeHidden();
});

test('DASH-16/17: job history is described in words, and upcoming jobs count down', async ({ page }) => {
  await visit(page, '/');
  const bar = page.getByRole('slider', { name: 'Run history of Home server', exact: true });
  await bar.focus();
  await page.keyboard.press('End');
  await expect(bar).toHaveAttribute('aria-valuetext', /runs/);
  await expect(page.getByText('This is not an uptime measurement.')).toBeVisible();
  await expect(page.getByText('3m 57s')).toBeVisible();
});

test('UX-13: a skeleton with the page title is shown while data loads', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/api/records', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/records');
  await expect(page.getByRole('heading', { level: 1, name: 'DNS records' })).toBeVisible();
  await expect(page.locator('.animate-shimmer').first()).toBeVisible();
  release();
  await settle(page);
  await expect(page.getByRole('table', { name: 'DNS records' })).toBeVisible();
});
