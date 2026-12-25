import path from 'node:path';
import { Page } from '@playwright/test';
import { PAGES, test, URLS, visit } from './support';
import { INTERACTIONS } from './scenes';

/** Writes the images used by the documentation: `npm run screenshots`. Not a check of the layout. */
const ROOT = path.resolve(__dirname, '../../screenshots');
const shoot = (page: Page, file: string, fullPage = false) =>
  page.screenshot({ path: path.join(ROOT, file), animations: 'disabled', caret: 'hide', fullPage });

const SIZES = [[1920, 1080], [1440, 900], [768, 1024], [390, 844], [375, 667]];
const phone = (width: number) => ({ hasTouch: width < 1024, isMobile: width < 700 });

for (const [width, height] of SIZES) {
  test.describe(`${width}`, () => {
    test.use({ viewport: { width, height }, ...phone(width) });
    for (const { name, path: url } of PAGES) {
      // Setup is only worth showing on an instance that still needs it
      const target = name === 'onboarding' ? `${URLS.empty}${url}` : url;
      test(name, async ({ page }) => {
        await visit(page, target, 'dark');
        await shoot(page, `${name}_${width}px.png`);
        if (['dashboard', 'settings'].includes(name) && [1440, 390].includes(width)) await shoot(page, `${name}_${width}px_full.png`, true);
      });
      if (width === 1440 || width === 390) {
        test(`${name} light`, async ({ page }) => {
          await visit(page, target, 'light');
          await shoot(page, `light/${name}_${width}px.png`);
        });
      }
    }
  });
}

for (const { name, file, use, run } of INTERACTIONS) {
  test.describe(file, () => {
    test.use({ viewport: { width: 1440, height: 900 }, ...use });
    test(name, async ({ page }) => {
      await run(page);
      await shoot(page, file);
    });
  });
}
