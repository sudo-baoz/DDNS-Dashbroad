# PulseDNS V2 Interface

What the pages show, and the rules behind the states they report. For colors, type and components see [Design System](DESIGN-SYSTEM.md).

## Pages

| Page | Address | Purpose |
|---|---|---|
| Overview | `/` | Overall health with every cause, key figures, the path from address to DNS record, runs, job history, public address, next jobs |
| Domains | `/domains` | Zones with managed records, jobs and problems; sync from Cloudflare |
| DNS records | `/records` | Search, filter, sort, create, edit, delete and bulk actions |
| DDNS jobs | `/jobs` | Create, edit, pause, run and delete jobs; run history |
| Remote agents | `/agents` | Agent status, last addresses, setup commands, revoke |
| Analytics | `/analytics` | Runs, success rate, run time and failures over a period, as far back as `LOG_RETENTION_DAYS` (90 by default); CSV export |
| Activity & logs | `/activity` | Audit log as table, timeline or compact list; CSV export |
| Notifications | `/notifications` | Discord webhook, events, limits, message preview, delivery history |
| Integrations | `/integrations` | Connect, test, replace and disconnect Cloudflare |
| Settings | `/settings` | General, appearance, engine, network, IP detection, privacy, health, diagnostics |
| Setup | `/onboarding` | Eight steps from an empty instance to a working job. It never opens by itself |

Old links keep working: `/settings?tab=agents` opens `/agents`, `/settings?tab=notifications` opens `/notifications`.

Filters and open details are part of the address, so a reload or a shared link shows the same view, and Back closes the details.

## Overall health

The rules are in `src/lib/health.ts` and are checked from the top:

| State | When |
|---|---|
| Setup required | No provider is connected, or there is no job |
| Unknown | The scheduler has never reported, every job is paused, or no job has run yet |
| Offline | No heartbeat from the scheduler for 45 seconds |
| Partial outage | A provider cannot be reached, or at least half of the active jobs are failing |
| Degraded | Anything else needs attention: a failing job, an offline agent that a job relies on, a record missing at the provider, or a notification that was not delivered in the last 24 hours |
| Operational | None of the above |

An offline agent that no active job uses is not a problem. A job that waits for an offline agent is reported once, as the agent.

## Agent status

PulseDNS does not know how often an agent is scheduled to report. It expects a report at least as often as the agent's fastest active job runs (5 minutes without jobs).

| State | When |
|---|---|
| Online | Reported within three of those intervals, or within 15 minutes, whichever is longer |
| Offline | Later than that |
| Never reported | No report yet |

## Figures

- **Success rate**: runs that ended with DNS up to date (`SUCCESS` or `NO_CHANGE`), as a share of all recorded runs. It is rounded down, so 100% always means no failure.
- **Average latency / run time**: a whole run, from detecting the address to the answer of the provider. The provider alone is not measured.
- **Compared with before**: the same length of time directly before the selected period. Nothing is shown when nothing ran then.
- Periods start on full hours and local midnights in the timezone from Settings. Across a change to or from daylight saving time, day boundaries are one hour off on one side.
- Live pages refresh every 20 seconds, analytics every 60 seconds. A hidden tab does not refresh.

## Kept in this browser

Theme, collapsed sidebar, privacy mode, hidden columns, chosen views and **which notifications were read** are stored in `localStorage`. PulseDNS has no user accounts, so another browser starts with its own read state.

## Privacy mode

The eye button masks IP addresses on screen and in CSV exports; Settings → Privacy can mask host names too. Form fields that you edit show the real value. It protects screenshots and shared screens. It is not access control: the API still returns the values.

## Keyboard

| Key | Action |
|---|---|
| `Ctrl K` or `⌘ K` | Search domains, records, jobs and agents, or run a command |
| `Esc` | Close the top dialog, drawer or menu |
| Arrow keys, `Home`, `End` | Move in menus, option groups and chart bars |

## Known limits

- One DNS provider is supported: Cloudflare. The others are listed as not supported yet.
- Records are limited to A and AAAA.
- The retry count from older versions is not shown in Settings, because the engine does not use it.
