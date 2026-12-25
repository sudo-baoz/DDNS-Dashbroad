import { ALL_PAGES } from '../../src/components/shell/nav';
import { expect, PAGES, test, URLS, visit } from './support';

test('NAV-01/02: every sidebar item opens its page and is marked as current', async ({ page }) => {
  await visit(page, '/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const { href, label } of [...ALL_PAGES].reverse()) {
    await nav.getByRole('link', { name: new RegExp(`^${label}`) }).click();
    await expect(page).toHaveURL(href);
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(PAGES.find((p) => p.path === href)!.heading);
  }
});

test('NAV-03/04/05: the sidebar collapses, stays so after a reload, and expands again', async ({ page }) => {
  await visit(page, '/');
  const width = async () => (await page.getByRole('complementary').first().boundingBox())!.width;
  const wide = await width();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect.poll(width).toBeLessThan(wide / 2);
  await page.reload();
  await expect.poll(width).toBeLessThan(wide / 2);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Domains' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect.poll(width).toBe(wide);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('NAV-06/07: the bottom bar and its More sheet lead everywhere', async ({ page }) => {
    await visit(page, '/');
    const bar = page.getByRole('navigation', { name: 'Main' });
    const direct = { Records: '/records', Jobs: '/jobs', Activity: '/activity', Overview: '/' };
    for (const [name, url] of Object.entries(direct)) {
      await bar.getByRole('link', { name: new RegExp(`^${name}`) }).tap();
      await expect(page).toHaveURL(url);
    }
    for (const { href, label } of ALL_PAGES.filter((i) => !Object.values(direct).includes(i.href))) {
      await bar.getByRole('button', { name: /^More/ }).tap();
      const sheet = page.getByRole('dialog', { name: 'More' });
      await sheet.getByRole('link', { name: new RegExp(`^${label}`) }).tap();
      await expect(page).toHaveURL(href);
      await expect(sheet).toBeHidden();
    }
  });
});

test('NAV-08: back and forward restore pages, filters and open details', async ({ page }) => {
  await visit(page, '/jobs');
  await page.getByLabel('Status').selectOption('Paused');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Execution History' }).click();
  await expect(page.getByRole('dialog', { name: 'Staging site' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByLabel('Status')).toHaveValue('Paused');
  await page.goForward();
  await expect(page.getByRole('dialog', { name: 'Staging site' })).toBeVisible();
});

test('NAV-09: addresses from version 1 lead to the new pages', async ({ page }) => {
  for (const [old, now] of [
    ['/settings?tab=notifications', '/notifications'],
    ['/settings?tab=agents', '/agents'],
    ['/login', '/'],
    ['/setup', '/'],
  ]) {
    await page.goto(old);
    await expect(page).toHaveURL(now);
  }
});

test('NAV-10: no page links to an address that does not exist', async ({ page, request }) => {
  test.slow();
  const links = new Set<string>();
  for (const origin of [URLS.demo, URLS.empty, URLS.outage]) {
    for (const { path } of PAGES) {
      await visit(page, origin + path);
      for (const href of await page.locator('a[href^="/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href')!))) links.add(href);
    }
  }
  expect(links.size).toBeGreaterThan(20);
  for (const href of links) expect((await request.get(href)).status(), href).toBe(200);
});
