# Interface Testing

These suites check how V2 looks and behaves with a lot of realistic data. Flows that change data are in `npm run test:e2e`; see [Testing](../TESTING.md).

| Command | Checks |
|---|---|
| `npm run test:ui` | Navigation, Overview, keyboard, focus, themes, privacy mode, long content, 200% text |
| `npm run test:responsive` | Every page at 12 viewports from 320x568 to 2560x1440, and a phone held sideways: no sideways scrolling, nothing hidden behind the navigation, touch targets |
| `npm run test:a11y` | axe-core on every page and overlay, in dark and light |
| `npm run test:visual:docker` | Screens compared with the approved images |
| `npm run screenshots` | Writes the images in `screenshots/` |
| `npm run verify` | Lint, types, unit, end-to-end, interface, responsive and accessibility |

All of them need a production build first: `npm run build`. Install the browsers once with `npx playwright install`.

axe-core finds only part of all accessibility problems. Passing it is not proof of WCAG conformance.

## The data

`playwright.demo.config.ts` starts three instances on ports 3110 to 3112: one with data, one empty, one during an outage. Each gets a new database in the system temp directory, filled by `test-support/seed-demo.cjs`.

- The data is invented. It uses domains and addresses reserved for documentation (`example.com`, `192.0.2.0/24`, `2001:db8::/32`).
- The seed script refuses a database that is not empty, and the Docker image never runs it.
- Server and browser clocks stand still at 2026-12-25 10:24:30 UTC, animations are off and the scheduler is disabled, so every run shows the same screens.

## Visual regression

Baselines are in `e2e/demo/baselines/`. Fonts render differently on every operating system, so they are made and compared in the Playwright container, the same image that CI uses. Docker is required:

```bash
npm run test:visual:docker
```

A run fails when more than 0.2% of the pixels differ. The expected, actual and difference images are in `test-results/docker-test-visual/`, or in the `interface-test-artifacts` of the CI run.

### Accepting a change

1. Open every difference image. Know which code change caused it.
2. If it is not intended, fix the code.
3. If it is intended, make new baselines:
   ```bash
   npm run test:visual:docker -- --update-snapshots
   ```
4. Look at the new images, and commit them together with the change that caused them.

CI never updates baselines. When `@playwright/test` is upgraded, change the image version in `.github/workflows/ci.yml` as well (a unit test checks this) and make new baselines.

## Other browsers

`npm run test:e2e` runs the core flows on Firefox, WebKit and mobile WebKit too. Mobile projects are emulation on a computer, not real devices.

If a browser does not start on your system, use the container:

```bash
scripts/playwright-in-docker.sh test:e2e --project Firefox
```
