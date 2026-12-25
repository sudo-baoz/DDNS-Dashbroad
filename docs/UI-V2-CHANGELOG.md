# V2 Interface Changelog

## Added

- Overall health on the Overview, with each cause and a link to fix it
- Update path: which address source feeds which records, and where it is broken
- Pages for Remote agents, Analytics, Notifications and Setup
- Command palette (`Ctrl K`), notification center, privacy mode
- Record creation, bulk actions, column selection, details drawers
- Run history, comparison with the previous period, CSV export
- Light, dark and system themes; collapsible sidebar; bottom navigation on small screens

## Changed

- Remote agents and notifications moved out of Settings. The old addresses redirect.
- Absolute times use the timezone from Settings instead of the browser's.
- Providers that cannot be connected yet are listed together instead of as cards.
- Animations and charts no longer need a library: `framer-motion`, `recharts` and `tailwind-merge` were removed. `geist` was added for the fonts, and `@axe-core/playwright` for tests.

## Fixed

- **Zone sync reported success when the provider refused.** It now answers HTTP 502 with the reason and logs a warning.
- Job and record responses included encrypted provider credentials and the hash of agent tokens. They are no longer sent to the browser.

## API

Additions only, except for the zone sync above.

| Endpoint | Change |
|---|---|
| `GET /api/analytics` | New: runs per period and job |
| `GET /api/ip/history` | New: address changes |
| `GET /api/agent/tokens/:id` | New: one agent with jobs, changes and log |
| `POST /api/records/refresh` | New: read up to 200 records from the provider again |
| `GET /api/dashboard/stats` | More fields: health, jobs, agents, version, timezone |
| `GET /api/activity` | More filters: time, resource, notable events |
| `POST /api/zones` | HTTP 502 when a provider could not be synced |

## Upgrading

There is no database migration and no new environment variable. Pull the new image and start it as before.
