# PulseDNS — Testing & Verification Strategy

This document describes the automated testing suites, testing principles, mock provider structures, and execution instructions for PulseDNS.

---

## 1. Overview

| Suite | Command | What it covers |
|---|---|---|
| Unit, integration, migration, regression | `npm run test` | Vitest, real SQLite, real API route handlers, real Bash and Python agents |
| End-to-end | `npm run test:e2e` | Playwright against the production build, desktop and mobile |
| Container | `./scripts/smoke-test.sh <image> <port>` | Startup, scheduler, restart, recreation and schema upgrade |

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
| `docs.test.ts` | Commands and settings named in the documentation exist |
| `ip-detector`, `crypto`, `cloudflare`, `notifications`, `homelab-security` | The underlying libraries |

---

## 3. End-to-End Browser Testing (Playwright)

```bash
npx playwright install chromium   # once
npm run test:e2e
```

This builds the app and starts it on port 3100 with its own database (`prisma/e2e.db`) and the stub services on port 4010. It does not reuse or change a running instance. Specs run at `1440x900` and `390x844`; `ddns-lifecycle.spec.ts` also checks the layout at 375, 390, 768, 1440 and 1920 pixels wide.

To repeat a run without rebuilding, use `npx playwright test`. Failed runs leave a trace and a screenshot in `test-results/`.

---

## 4. Multi-Viewport Visual Inspection & Screenshots

PulseDNS includes an automated visual snapshot generator that captures screenshots across 5 standard viewport resolutions:

| Viewport Target | Width x Height | File Name Pattern |
|---|---|---|
| Desktop Widescreen | 1920 x 1080 | `screenshots/<page>_1920px.png` |
| Laptop Display | 1440 x 900 | `screenshots/<page>_1440px.png` |
| Tablet Portrait | 768 x 1024 | `screenshots/<page>_768px.png` |
| Mobile Standard | 390 x 844 | `screenshots/<page>_390px.png` |
| Mobile Compact | 375 x 667 | `screenshots/<page>_375px.png` |

### Capturing Screenshots
```bash
npm run build && npm run screenshots
```
All images are exported to the `./screenshots` directory for visual review.
