# Bug Fix Report: DDNS Reliability

Reviewed against commit `98f829d`. CI results are not listed here; see the checks on the pull request.

## Read before upgrading

**The scheduler did not run in the Docker image before this release.** The image lacked `next.config.js`, so Next.js never loaded the code that starts the scheduler and the notification worker, and `/api/health` reported `"worker":"idle"`. Updates only happened through Force Update or an agent report. After upgrading, every enabled job runs on its interval. Pause the jobs you do not want to run before you upgrade.

## Summary

| ID | Severity | Problem | Status |
|---|---|---|---|
| BUG-01 | High | One address field per agent, so IPv4 and IPv6 reports overwrote each other | Fixed |
| BUG-02 | High | Agent API and clients reported success although DNS updates failed | Fixed |
| BUG-03 | Medium | Force Update recorded an IP change when the address was the same | Fixed |
| BUG-04 | Medium | Jobs accepted invalid combinations, such as an A record with IPv6 | Fixed |
| BUG-05 | Medium | Job and record were saved separately and could end up inconsistent | Fixed |
| BUG-06 | Medium | Weekly digest counted only 24 hours | Fixed |
| BUG-07 | Medium | DNS changes made outside PulseDNS were never noticed | Fixed |
| BUG-08 | Low | `npm run test:e2e` was documented but did not exist | Fixed |
| BUG-09 | Low | License statements contradict each other | **Owner decision needed** |
| Extra | High | Scheduler never started in the Docker image | Fixed |

## Details

### BUG-01: IPv4 and IPv6 of an agent

- **Cause:** `RemoteAgent.lastReportedIp` held whichever family was reported last, and jobs of either family read it.
- **Fix:** separate address and timestamp columns per family. A job only uses the address of its record's family. If that family was never reported, the job waits (`WAITING_FOR_IP`) instead of failing. Agents can report `ipv4`, `ipv6` or both; the older `ip` field still works.
- **Files:** `prisma/schema.prisma`, the new migration, `src/app/api/agent/`, `src/lib/ddns-engine.ts`, `src/lib/ip-detector.ts`, `scripts/pulsedns-agent.{sh,py}`, Settings page.
- **Tests:** `agent-api`, `agent-clients`, `legacy-upgrade`, `e2e/ddns-lifecycle.spec.ts`.

### BUG-02: false success from agents

- **Cause:** the API answered `success: true` without looking at job results, and the clients checked only the HTTP status.
- **Fix:** `success` is false when any job failed. `status` and `summary` give the detail, and `ipAccepted` says whether the address was stored. Both clients check the body and exit 1 on failure.
- **Files:** `src/app/api/agent/update/route.ts`, `scripts/pulsedns-agent.{sh,py}`.
- **Tests:** `agent-api`, `agent-clients` (runs the real scripts).

### BUG-03: false IP history

- **Cause:** a forced run was treated as an address change.
- **Fix:** history and the change notification are written only when the public address differs from the last one and the provider accepted the update. Executions touching the same record run one at a time.
- **Files:** `src/lib/ddns-engine.ts`.
- **Tests:** `ddns-engine` (DNS-01 to DNS-13).

### BUG-04 and BUG-05: job validation and atomic writes

- **Cause:** request bodies went to the database almost unchecked, and the job and its record were written by separate statements.
- **Fix:** shared validation on create and edit, with the IP family derived from the record type. Related writes share one transaction. An already invalid job can still be paused or deleted.
- **Files:** `src/lib/job-config.ts`, `src/app/api/jobs/`, Jobs page.
- **Tests:** `jobs-api`.

### BUG-06: weekly digest

- **Cause:** the query always used the last 24 hours, and the digest was marked as sent even if it could not be queued.
- **Fix:** the window follows the schedule (24 hours or 7 days) and starts where the previous one ended. A digest that could not be queued stays due, and overlapping checks queue it once.
- **Files:** `src/lib/notifications/`, `src/lib/scheduler.ts`.
- **Tests:** `digest-and-queue`.

### BUG-07: DNS drift

- **Cause:** when the public address was unchanged, the provider was never asked.
- **Fix:** each managed record is compared with the provider every 30 minutes (`DNS_RECONCILE_INTERVAL_MINUTES`, minimum 5). A changed address is restored and logged as `DNS_DRIFT`, not as an IP change. A record deleted at the provider is reported and never recreated.
- **Files:** `src/lib/ddns-engine.ts`, `src/lib/providers/`.
- **Tests:** `ddns-engine` (DNS-14 to DNS-22, DNS-08).

### BUG-08: E2E command

- **Fix:** `npm run test:e2e` builds the production app and runs every spec with its own database and local stub services. CI uses the same command.
- **Files:** `package.json`, `playwright.config.ts`, `.github/workflows/ci.yml`, `e2e/`, `test-support/`.
- **Tests:** `docs` checks that documented commands and settings exist.

### BUG-09: license

`README.md` says MIT, while `package.json` and `package-lock.json` say ISC. No `LICENSE` file exists in the history. Nothing was changed. The owner needs to choose the license and the copyright holder, then add `LICENSE` and make the other files match.

### Also fixed

- Scheduler missing from the Docker image (`Dockerfile`). `scripts/smoke-test.sh` now fails if it is not running.
- "Connection recovered" alerts looked up a different key from "connection lost".
- Notifications interrupted by a restart stayed in `SENDING` forever.
- An update overwrote TTL and proxy settings changed at the provider. Only the address is sent now.
- Failure of a public-IP lookup service was reported as a DNS provider outage.
- Provider requests had no time limit; they now stop after 10 seconds.

## Database

One migration, `20261225000000_agent_dual_stack_and_reconcile`, adds nullable columns and copies each agent's last address to its family. No data is removed. See [Database Upgrade & Rollback](DATABASE-UPGRADE.md).

## Compatibility

- Existing agent tokens and scripts keep working. Scripts that read `success` now see `false` when a DNS update failed.
- The previous release can run on the upgraded database.
- The job API rejects invalid combinations it used to accept, with HTTP 400.

## Remaining limitations

- Cloudflare and Discord were tested through local stubs, not the real services.
- A notification can arrive twice if the app stops while sending it.
- Two events of the same type for the same target within about two minutes can be merged into one notification.
- Several jobs with different address sources on one record will overwrite each other's address.
- Record locks work within one process. Run a single PulseDNS instance per database.

## Test again

```bash
npm ci
npm run lint && npm run typecheck
npm run test:unit
npx playwright install chromium
npm run test:e2e
docker build -t pulsedns:local-test .
bash scripts/smoke-test.sh pulsedns:local-test 3055   # Linux
```
