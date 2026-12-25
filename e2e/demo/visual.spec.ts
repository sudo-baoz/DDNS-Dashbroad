import { expect, PAGES, test, visit } from './support';
import { INTERACTIONS } from './scenes';

/** Compares screens with the approved images in ./baselines. See docs/UI-TESTING.md to update them. */
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

for (const theme of ['dark', 'light'] as const) {
  for (const { name, path } of PAGES.filter((p) => ['dashboard', 'records', 'jobs', 'agents', 'activity', 'settings', 'notifications', 'analytics'].includes(p.name))) {
    test(`${name}, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await visit(page, path, theme);
      await expect(page).toHaveScreenshot(`${name}-${theme}.png`, { fullPage: true });
    });
  }
}

test.describe('on a phone', () => {
  test.use(PHONE);
  for (const { name, path } of PAGES.filter((p) => ['dashboard', 'records', 'jobs'].includes(p.name))) {
    test(name, async ({ page }) => {
      await visit(page, path);
      await expect(page).toHaveScreenshot(`${name}-phone.png`, { fullPage: true });
    });
  }
});

for (const { name, file, use, run } of INTERACTIONS.filter((i) => i.baseline)) {
  test.describe(name, () => {
    test.use({ viewport: { width: 1440, height: 900 }, ...use });
    test('matches', async ({ page }) => {
      await run(page);
      await expect(page).toHaveScreenshot(file.split('/')[1]);
    });
  });
}
