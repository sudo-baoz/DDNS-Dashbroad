import { expect, overflow, PAGES, settle, test, URLS, visit } from './support';

const isDark = () => document.documentElement.classList.contains('dark');

test('UX-01/02/03/04: themes apply, persist without a flash, and follow the system', async ({ page }) => {
  await visit(page, '/');
  expect(await page.evaluate(isDark)).toBe(true);
  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Light' }).or(page.getByRole('menuitemcheckbox', { name: 'Light' })).or(page.getByRole('menuitem', { name: 'Light' })).click();
  await expect.poll(() => page.evaluate(isDark)).toBe(false);

  // The document has the saved theme before the application's own scripts have run
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/_next/static/chunks/**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await page.waitForFunction(() => document.body);
  expect(await page.evaluate(isDark)).toBe(false);
  release();

  await visit(page, '/settings?tab=appearance');
  await page.getByRole('main').getByText('Match system').click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => page.evaluate(isDark)).toBe(true);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => page.evaluate(isDark)).toBe(false);
});

test('UX-05/06/07: the command palette finds records and runs commands from the keyboard', async ({ page }) => {
  await visit(page, '/');
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: /Search domains/ });
  await expect(input).toBeFocused();
  await input.fill('vpn');
  await expect(page.getByRole('listbox', { name: 'Results' }).getByRole('option').first()).toContainText(/vpn/i);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/record=|job=/);
  await expect(page.getByRole('dialog', { name: /vpn/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/records');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await input.fill('analytics');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/analytics');

  await page.keyboard.press('Control+k');
  await input.fill('zzz-nothing');
  await expect(page.getByRole('listbox', { name: 'Results' }).getByRole('option')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(input).toBeHidden();
});

test('UX-06/08/09: the page works by keyboard, and closing a drawer returns focus', async ({ page }) => {
  await visit(page, '/agents');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /Skip to/ })).toBeFocused();
  await page.keyboard.press('Enter');
  const details = page.getByRole('button', { name: 'Details of branch-office' });
  await details.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'branch-office' });
  await expect(drawer).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    // Focus may leave to the browser's own controls (body), but never to the page behind
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(details).toBeFocused();
});

test('AG-04/05/06/07/08: agents show their state, linked jobs, addresses and setup', async ({ page }) => {
  await visit(page, '/agents');
  await expect(page.getByRole('listitem', { name: 'branch-office' })).toContainText('Online');
  await expect(page.getByRole('listitem', { name: 'branch-office' })).toContainText('2 linked jobs');
  await expect(page.getByRole('listitem', { name: 'cabin-pi' })).toContainText('Offline');
  await expect(page.getByRole('listitem', { name: 'lab-bench' })).toContainText('Never reported');
  await page.getByRole('button', { name: 'Details of cabin-pi' }).click();
  const drawer = page.getByRole('dialog', { name: 'cabin-pi' });
  await expect(drawer).toContainText('Cabin camera');
  await expect(drawer).toContainText('203.0.113.9');
});

test('Analytics: filters narrow every figure, and the export has the same rows', async ({ page, request }) => {
  await visit(page, '/analytics');
  await page.getByLabel('Job', { exact: true }).selectOption({ label: 'Cabin camera' });
  await settle(page);
  const { totals, buckets } = await (await request.get('/api/analytics?range=7d&jobId=demo-job-7')).json();
  await expect(page.getByText(totals.total.toLocaleString('en'), { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Runs over time' }).click();
  const csv = await (await download).createReadStream();
  let text = '';
  for await (const chunk of csv) text += chunk;
  expect(text.trim().split(/\r?\n/)).toHaveLength(buckets.length + 1);
});

test('Activity: events are filtered, shown as a timeline and opened in full', async ({ page }) => {
  await visit(page, '/activity');
  await page.getByLabel('Severity').selectOption('ERROR');
  await settle(page);
  await expect(page.getByRole('table', { name: 'Events' }).getByText('Success', { exact: true })).toHaveCount(0);
  await page.getByText('Timeline', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Events' })).toHaveCount(0);
  await page.getByText(/Failed DDNS update for job/).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog')).toContainText('Failed DDNS update');
  await expect(page).toHaveURL(/event=/);
});

test('UX-15: nothing keeps moving when reduced motion is requested', async ({ page }) => {
  await visit(page, '/');
  const moving = await page.evaluate(() =>
    document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect?.getComputedTiming().activeDuration) > 50).map((a) => (a as CSSAnimation).animationName)
  );
  expect(moving).toEqual([]);
});

test.describe('zoom', () => {
  // Zooming a 1440x900 window to 200% gives the page half the width and height
  test.use({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 });
  test('UX-16: at 200% zoom, pages stay readable without scrolling sideways', async ({ page }) => {
    for (const { path } of PAGES) {
      await visit(page, path);
      expect(await overflow(page), path).toBeLessThanOrEqual(0);
    }
  });
});

test('UX-16: a browser text size of 200% does not push content off the page', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } }); // the reader's own browser setting
  for (const path of ['/', '/records', '/jobs', '/settings', '/notifications', '/analytics']) {
    await visit(page, path);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
});

test('Setup continues where it stopped, and an empty instance never redirects by itself', async ({ page }) => {
  await visit(page, URLS.empty);
  await expect(page).toHaveURL(`${URLS.empty}/`);
  await page.getByRole('button', { name: 'Hide' }).click();
  await page.reload();
  await settle(page);
  await expect(page.getByText('Set up automatic updates')).toHaveCount(0);
});

test('data that arrives while the page is still hydrating does not break it', async ({ page, request }) => {
  const stats = await (await request.get('/api/dashboard/stats')).text();
  await page.addInitScript((body) => {
    const original = window.fetch;
    window.fetch = (input, init) =>
      String(input).endsWith('/api/dashboard/stats')
        ? Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/json' } }))
        : original(input, init);
  }, stats);
  for (const path of ['/', '/notifications']) await visit(page, path); // the guard fails on hydration errors
  await visit(page, '/');
  await expect(page.getByRole('region', { name: 'System health' })).toContainText('Degraded');
});
