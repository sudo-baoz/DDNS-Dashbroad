import { Page } from '@playwright/test';
import { expect, overflow, PAGES, settle, test, visit } from './support';

const VIEWPORTS = [
  [320, 568], [360, 800], [375, 667], [390, 844], [430, 932], [768, 1024],
  [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1920, 1080], [2560, 1440],
  [844, 390], // a phone held sideways
];

/** Things that stick out of the window, or text cut off without an ellipsis to say so. */
const defects = (page: Page) =>
  page.evaluate(() => {
    const name = (e: Element) => `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)}"`;
    const scrolls = (e: Element | null): boolean => !!e && e !== document.documentElement && (['auto', 'scroll', 'hidden'].includes(getComputedStyle(e).overflowX) || scrolls(e.parentElement));
    const shown = [...document.querySelectorAll<HTMLElement>('body *')].filter((e) => e.checkVisibility() && e.offsetWidth > 1 && e.offsetHeight > 1 && !e.closest('.sr-only') && getComputedStyle(e).visibility !== 'hidden');
    const outside = shown.filter((e) => {
      const box = e.getBoundingClientRect();
      return (box.right > innerWidth + 1 || box.left < -1) && !scrolls(e.parentElement);
    });
    const cut = shown.filter((e) => e.matches('button,h1,h2,h3,label,dt') && e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'hidden' && getComputedStyle(e).textOverflow !== 'ellipsis');
    return [...outside.map((e) => `outside: ${name(e)}`), ...cut.map((e) => `cut: ${name(e)}`)].slice(0, 5);
  });

async function expectInside(page: Page, locator: ReturnType<Page['locator']>) {
  await expect(locator).toBeVisible();
  const box = (await locator.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
}

for (const [width, height] of VIEWPORTS) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1024 });

    test('every page fits', async ({ page }) => {
      for (const { path, heading } of PAGES) {
        await visit(page, path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
        expect(await overflow(page), `${path} scrolls sideways`).toBeLessThanOrEqual(0);
        expect(await defects(page), path).toEqual([]);

        // The end of the page can be scrolled clear of the bottom navigation
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        const gap = await page.evaluate(() => {
          const bar = [...document.querySelectorAll('nav')].find((n) => getComputedStyle(n).position === 'fixed' && n.offsetHeight);
          const main = document.querySelector('main')!;
          const last = [...main.querySelectorAll('*')].reduce((m, e) => Math.max(m, e.checkVisibility() && e.getBoundingClientRect().height ? e.getBoundingClientRect().bottom : 0), 0);
          return bar ? bar.getBoundingClientRect().top - last : 0;
        });
        expect(gap, `${path} is covered by the bottom navigation`).toBeGreaterThanOrEqual(-1);
      }
    });

    test('dialogs, drawers and menus stay on screen and can be closed', async ({ page }) => {
      for (const [path, submit] of [['/jobs?new=1', 'Create Job'], ['/records?new=1', 'Create Record'], ['/agents?new=1', 'Create token'], ['/jobs?job=demo-job-1', 'Run now'], ['/agents?agent=demo-agent-branch', 'Revoke agent'], ['/records?record=demo-record-1', 'Edit record']]) {
        await visit(page, path);
        const dialog = page.locator('dialog[open]');
        await expectInside(page, dialog);
        await expectInside(page, dialog.getByRole('button', { name: submit, exact: true }));
        await dialog.getByRole('button', { name: submit, exact: true }).click({ trial: true });
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await expect(dialog).toHaveCount(0);
      }

      await page.getByRole('button', { name: /^Notifications/ }).click();
      await expectInside(page, page.getByRole('dialog', { name: 'Notifications' }));
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Theme' }).click();
      await expectInside(page, page.getByRole('menu', { name: 'Theme' }));
      await page.keyboard.press('Escape');
      await page.locator('body').press('Control+k');
      await expectInside(page, page.locator('dialog[open]'));
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    });
  });
}

test('resizing between desktop and phone keeps the page usable', async ({ page }) => {
  await visit(page, '/records');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('complementary').first()).toBeHidden();
  await page.getByRole('button', { name: /^Filters/ }).click();
  await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 }); // the sheet is open while the layout changes
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'DNS records' })).toBeVisible();
  await settle(page);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Create record' }).click({ trial: true });
});

test('a sticky header never covers the field being edited', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, '/notifications');
  for (const label of ['Display name', 'Minimum severity', 'Digest schedule']) {
    const field = page.getByLabel(label);
    await field.focus();
    const top = (await field.boundingBox())!.y;
    const header = (await page.getByRole('banner').boundingBox())!;
    expect(top, label).toBeGreaterThanOrEqual(header.y + header.height);
  }
});
