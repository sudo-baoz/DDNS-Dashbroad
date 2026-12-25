import base from './playwright.config';

/** Regenerates the images in ./screenshots. Requires a build (`npm run build`). */
export default {
  ...base,
  testIgnore: undefined,
  testMatch: '**/screenshots.spec.ts',
  timeout: 120000,
  projects: base.projects?.slice(0, 1),
};
