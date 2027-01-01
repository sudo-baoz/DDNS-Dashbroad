# PulseDNS — Testing & Verification Strategy

This document describes the automated testing suites, testing principles, mock provider structures, and execution instructions for PulseDNS.

---

## 1. Overview

| Suite | Command | What it covers |
|---|---|---|
| Unit, integration, migration, regression | `npm run test` | Vitest, real SQLite, real API route handlers, real Bash and Python agents |
| End-to-end | `npm run test:e2e` | Playwright against the production build: every flow on desktop and mobile Chromium, core flows on Firefox, WebKit and mobile WebKit |
| Interface | `npm run test:ui`, `test:responsive`, `test:a11y`, `test:visual:docker` | Read-only checks of layout, keyboard, accessibility and appearance; see [Interface Testing](docs/UI-TESTING.md) |
| Container | `./scripts/smoke-test.sh <image> <port>` | Startup, refused keys, scheduler, restart, recreation, re-encryption and schema upgrade |

No suite contacts Cloudflare, Discord or public IP services. `test-support/stub-services.cjs` is an HTTP server that stands in for them, and `test-support/reroute-fetch.cjs` sends the app's outgoing requests to it. A passing run therefore shows that PulseDNS behaves correctly against that stand-in, not that the real services were reached.

---

## 2. Unit & Integration Testing (Vitest)

```bash
npm run test
```

Requires Python 3, Bash and curl on the `PATH`. Every test file gets its own migrated SQLite database in the system temp directory, so your development database is never used.

| File in `src/__tests__/` | Covers |
|---|---|
| `agent-api.test.ts` | Agent endpoint: IPv4/IPv6 separation, legacy payloads, response contract |
| `agent-clients.test.ts` | The shipped agent scripts, run as processes: output, exit codes, payloads |
| `ddns-engine.test.ts` | Change detection, forced updates, locking, outages, reconciliation |
| `jobs-api.test.ts` | Job validation and transaction rollback |
| `digest-and-queue.test.ts` | Digest periods, enqueueing, retries, recovery after a restart |
| `legacy-upgrade.test.ts`, `migrations.test.ts` | Upgrading existing databases and creating new ones |
| `v2-api.test.ts` | Analytics, zone sync, record refresh, filters, and that no response contains a secret |
| `v2-logic.test.ts` | Health and agent status rules, privacy masking, CSV, time and address formatting, redirects |
| `docs.test.ts` | Commands and settings named in the documentation exist |
| `provider-sync.test.ts` | Paged zone and record lists, missing records, token replacement |
| `alerts-and-retention.test.ts` | Provider state, retry delays, deduplication keys, log clean-up |
| `input-validation.test.ts` | Notification settings and record input |
| `access-control.test.ts` | Host and origin checks, sign-in, sessions |
| `encryption-key.test.ts` | Refused keys, startup, and moving stored secrets to a new key |
| `database-connection.test.ts` | One SQLite connection for every installation, WAL |
| `ip-detector`, `crypto`, `cloudflare`, `notifications`, `homelab-security` | The underlying libraries |

---

## 3. End-to-End Browser Testing (Playwright)

```bash
npx playwright install   # once
npm run test:e2e
```

This builds the app and starts it on port 3100 with its own database (`prisma/e2e.db`) and the stub services on port 4010. It does not reuse or change a running instance.

| Project | Screen | Tests |
|---|---|---|
| Desktop Chrome | 1440x900 | All |
| Mobile Chrome | 390x844, emulated | All |
| Firefox, WebKit | 1440x900 | Tests marked `@critical` |
| Mobile Safari | iPhone 14, emulated | Tests marked `@critical` |

To repeat a run without rebuilding, use `npx playwright test`. Projects can run at the same time in separate processes, each with its own ports and database: `E2E_SLOT=1 npx playwright test --project Firefox`. Failed runs leave a trace and a screenshot in `test-results/`.

---

## 4. Screenshots

```bash
npm run build && npm run screenshots
```

Writes the images in `screenshots/` from invented demonstration data:

| Images | Screens |
|---|---|
| `<page>_<width>px.png` | 12 pages, dark, at 1920x1080, 1440x900, 768x1024, 390x844 and 375x667 |
| `light/` | The same pages, light, at 1440x900 and 390x844 |
| `<page>_<width>px_full.png` | Overview and Settings, whole page |
| `interactions/`, `states/` | Open dialogs, drawers and menus; empty, failed and private states |

The images illustrate the documentation. Automated comparison uses separate baselines; see [Interface Testing](docs/UI-TESTING.md).
