# PulseDNS — System Architecture

This document describes the architectural principles, data flow, provider abstraction layers, and background scheduler mechanics of PulseDNS.

```mermaid
graph TD
    Client[Web Browser / Dashboard UI] -->|HTTP| Guard[Origin Check]
    Guard --> API[Next.js App Router API Routes]
    RemoteAgent[Remote Home Server / Router] -->|Bearer Token HTTP POST| AgentAPI[/api/agent/update]
    
    API --> Engine[DDNS Automation Engine]
    AgentAPI --> Engine

    subgraph "DDNS Execution Engine"
        Engine --> IPDetect[Public IP Detector (IPv4 / IPv6)]
        Engine --> Lock[In-Memory Concurrency Mutex]
        Engine --> Comparator[IP Difference Comparator]
        Engine --> Retry[Bounded Backoff Retry]
    end

    subgraph "Provider Plugin Layer"
        Comparator --> Factory[Provider Factory Registry]
        Factory --> Cloudflare[Cloudflare DNS Adapter v4]
        Factory -.-> DuckDNS[DuckDNS Adapter - Coming Soon]
        Factory -.-> AWS[AWS Route 53 - Coming Soon]
    end

    Cloudflare --> CFAPI[Cloudflare Public API v4]

    subgraph "Persistence & Telemetry"
        Engine --> DB[(Prisma ORM / SQLite)]
        Engine --> Audit[Audit & Structured Logger]
    end

    subgraph "Continuous Automation"
        Instrumentation[Server Startup (instrumentation.ts)] --> Worker[Background Scheduler Daemon]
        Worker -->|Check Due Jobs Every 10s| Engine
        Worker -->|Heartbeat Every 15s| DB
    end
```

---

## 1. Provider Adapter Architecture

To prevent provider-specific lock-in, all DNS operations are routed through a standardized TypeScript interface:

```typescript
export interface DNSProviderAdapter {
  readonly providerId: string;
  readonly providerName: string;

  getCapabilities(): ProviderCapabilities;
  testConnection(credentials: Record<string, any>): Promise<ConnectionTestResult>;
  validateCredentials(credentials: Record<string, any>): Promise<ValidationResult>;
  listZones(credentials: Record<string, any>): Promise<ProviderZone[]>;
  listRecords(credentials: Record<string, any>, zoneId: string): Promise<ProviderRecord[]>;
  getRecord(credentials: Record<string, any>, zoneId: string, recordId: string): Promise<ProviderRecord>;
  createRecord(credentials: Record<string, any>, zoneId: string, input: CreateRecordInput): Promise<ProviderRecord>;
  updateRecord(credentials: Record<string, any>, zoneId: string, recordId: string, input: UpdateRecordInput): Promise<ProviderRecord>;
  deleteRecord?(credentials: Record<string, any>, zoneId: string, recordId: string): Promise<boolean>;
}
```

### Implementing Future Providers
Adding providers (such as DuckDNS, AWS Route 53, or Google Cloud DNS) is accomplished by:
1. Creating an adapter in `src/lib/providers/<provider-name>.ts` implementing `DNSProviderAdapter`.
2. Registering the adapter in `src/lib/providers/factory.ts`.
3. Updating the status in `PROVIDERS_METADATA` from `'coming_soon'` to `'active'`.
No modifications to the core DDNS engine, database models, or scheduler are required.

---

## 2. Cloudflare DNS Integration (Phase 1)

PulseDNS communicates with official Cloudflare v4 REST API endpoints:
- **Token Verification**: `GET https://api.cloudflare.com/client/v4/user/tokens/verify`
- **Zone Enumeration**: `GET https://api.cloudflare.com/client/v4/zones?per_page=50&page={n}`
- **Record Listing**: `GET https://api.cloudflare.com/client/v4/zones/{zone_id}/dns_records?per_page=100&page={n}`
- **Record Update**: `PATCH https://api.cloudflare.com/client/v4/zones/{zone_id}/dns_records/{record_id}`

Lists are read until `result_info.total_pages`. A list with an unreadable page is not used at all.

### Zone Sync
A sync (**Sync** in the UI, or connecting a token) copies every zone and its A and AAAA records. Records that Cloudflare no longer lists are marked as missing, never deleted, and only after every page of their zone was read. The mark is removed when the record is back. The records of a zone are written in one transaction. One unreadable zone is reported and does not stop the others.

PulseDNS stores one Cloudflare token. Connecting another one answers 409 until the request confirms the replacement (`"replace": true`).

### Properties Preservation
When updating DNS records, Cloudflare's `PATCH` endpoint is utilized with targeted fields. Existing properties such as `proxied` (orange cloud vs gray cloud), `ttl`, and comments are strictly preserved unless explicitly edited by the user.

---

## 3. DDNS Automation & Update Lifecycle

The DDNS execution loop follows strict idempotency and change-detection rules:

1. **Trigger**: Fired either automatically by the background worker, via manual "Run Now" in the UI, or upon receipt of a Remote Agent check-in.
2. **Concurrency Guard**: Executions that touch the same DNS record run one after another, across the scheduler and the API. A second trigger waits, then sees the updated record and usually ends as `NO_CHANGE`.
3. **Target IP Resolution**:
   - `SERVER_IP`: Outbound detection using redundant mirrors (`api.ipify.org`, `icanhazip.com`, `ifconfig.me`).
   - `REMOTE_AGENT`: The agent's latest address of the job's own family (`lastReportedIPv4` or `lastReportedIPv6`). The other family is never used instead. Until one is reported, the job is `WAITING_FOR_IP`.
4. **Validation**: IP string is parsed against strict IPv4 or IPv6 regular expressions and Node `net.isIP`.
5. **No-Change Optimization**:
   - If the detected IP is identical to the current DNS record IP, an audit status of `NO_CHANGE` is recorded.
   - **No outbound write request is dispatched to Cloudflare**, preventing unnecessary API rate limit usage and audit clutter.
6. **Provider Update**:
   - Provider credentials are decrypted using AES-256-GCM.
   - Cloudflare API is invoked to update the record. Only the address is sent, so TTL and proxy settings are left as they are.
   - Response payload is validated for `success: true`.
7. **Persistence & History**:
   - `DdnsExecution` record is written with latency measurement in milliseconds.
   - `IpHistory` gets a row, and `PUBLIC_IP_CHANGED` is sent, only when the public IP differs from the last one detected. Forced updates and drift repairs with an unchanged IP are recorded as executions only.
   - Next execution timestamp is updated based on configured interval.
8. **Failure**:
   - The next attempt comes after 60 seconds (or the job's interval, if shorter), then twice as long after every further failure, up to one hour. `DdnsJob.failureCount` holds the count; a success, an edit of the job or a new provider token resets it.
   - The activity log entry and the notification are written when a job starts to fail, not for each retry. Every attempt is stored as an execution.
   - Manual runs and agent reports do not wait for the delay.

### DNS Reconciliation

When the IP is unchanged, the engine periodically reads the record from the provider API to find changes made outside PulseDNS. It does this every `DNS_RECONCILE_INTERVAL_MINUTES` (default 30, minimum 5) for managed records with an enabled job.

| Provider says | Result |
|---|---|
| Same address | Nothing is written |
| Different address | `DNS_DRIFT` audit entry, then the address is restored |
| Record missing, or its type changed | Job is `FAILED`, reported once. The record is not recreated |
| Error or timeout | Local data is kept and the check repeats after 5 minutes |

Reading the provider API instead of public DNS matters for proxied records, whose public answers are Cloudflare edge addresses.

### Record Ownership (`isManaged`)

`isManaged` means PulseDNS may correct the record during reconciliation. Creating a job sets it. Deleting a job does not clear it, because a record can be managed without a job or have several. Switching a record to unmanaged stops drift repair but not its jobs; pause or delete those to stop updates entirely.

### Notification Filters

The state of the provider (reachable or down) is recorded before any filter is applied, also while notifications are off. Cooldown and the outbox's idempotency key use the agent, then the record, then the domain of an event, so two agents, or the A and AAAA records of one name, never silence each other.

### Notification Delivery

| Status | Meaning |
|---|---|
| `PENDING` | Stored in the outbox, not sent yet |
| `SENDING` | A request to Discord is in progress |
| `RETRYING` | A temporary failure; another attempt is scheduled |
| `SENT` | Discord accepted the message |
| `FAILED` | A permanent error, or all attempts used |

Deliveries interrupted by a restart are sent again, so delivery is at-least-once and a duplicate is possible after a crash.

The daily digest covers exactly 24 hours and the weekly digest exactly 7 days, start inclusive and end exclusive. Each period begins where the previous one ended. `lastSummaryAt` is the end of the last period placed in the outbox, not proof of delivery; if enqueueing fails it stays unchanged and the digest is tried again within 15 minutes.

---

## 4. Background Scheduler Daemon

PulseDNS utilizes Next.js server instrumentation (`src/instrumentation.ts`):
- When the Node.js server bootstraps, `register()` initializes `startDDNSScheduler()`.
- The worker executes independently of user browser sessions.
- An in-memory timer polls due jobs every 10 seconds.
- Executions, audit entries and IP history older than `LOG_RETENTION_DAYS` (default 90) are deleted at startup and once a day. The newest IP change of each record is kept.
- A heartbeat timestamp is written to `ApplicationSettings` every 15 seconds, enabling the UI to accurately reflect worker health (`ACTIVE` vs `IDLE`).
- Graceful shutdown handles `SIGINT` and `SIGTERM` signals to terminate ongoing operations safely.

---

## 5. Database Access

The server and the scripts create their Prisma client in `scripts/prisma-client.cjs`. It uses Prisma's `better-sqlite3` adapter with one connection, and makes a query wait while another request has a transaction open. Without that, the query would join the transaction and be lost if it rolls back. For the same reason, code inside `prisma.$transaction(async (tx) => ...)` must use `tx`, never `prisma`.

Dates are stored in milliseconds. `prisma.config.js` configures the command line tool. Prisma stays on version 7: version 8 has no upgrade path for SQLite.

---

## 6. Web Interface

Pages live in `src/app/(dashboard)/` and render in the browser with data from the API routes.

- **Data**: every request goes through a hook in `src/lib/queries.ts` (React Query). Components that ask for the same data share one request. Live data refreshes every 20 seconds while the tab is visible.
- **One source for health**: `/api/dashboard/stats` computes the overall state on the server with `src/lib/health.ts`. The sidebar, the header and the Overview only display it.
- **Statistics**: `src/lib/analytics.ts` groups runs by job and period in SQLite and returns only the totals. A period over one million stored runs takes well under a second.
- **Secrets**: rows with credentials or token hashes are read with the field lists in `src/lib/public-select.ts`. A unit test checks that no response contains a secret.
- **State**: filters and open details are in the URL, preferences in `localStorage`. There is no other client store.

See [V2 Interface](docs/UI-V2.md) and [Design System](docs/DESIGN-SYSTEM.md).
