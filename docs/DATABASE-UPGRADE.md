# Database Upgrade & Rollback

Migrations run automatically when the Docker container starts. Without Docker, run `npm run db:migrate`. Never use `prisma migrate reset` or `prisma db push` on a database you want to keep.

## Prisma 7

The release that moves from Prisma 5 to 7 reads and writes the same database file; nothing is converted. Connection parameters in `DATABASE_URL`, such as `connection_limit`, no longer have an effect. Installations without Docker need Node.js 20.19 or newer and must run `npm ci` before `npm run db:migrate`.

## Migration `20270101000000_retry_backoff_and_log_indexes`

Adds `DdnsJob.failureCount` (0 for existing jobs) and time indexes on `DdnsExecution`, `IpHistory` and `AuditLog`. No existing value is changed.

**Old log rows are deleted at the first start after this upgrade.** Executions, activity entries and IP history older than 90 days are removed, and Analytics can then show no more than that. To keep them longer, set `LOG_RETENTION_DAYS` in `.env` before you upgrade, and back up the database first.

## Migration `20261225000000_agent_dual_stack_and_reconcile`

It only adds nullable columns; no table is rebuilt and no row is removed.

| Table | New columns |
|---|---|
| `RemoteAgent` | `lastReportedIPv4`, `lastReportedIPv4At`, `lastReportedIPv6`, `lastReportedIPv6At` |
| `DnsRecord` | `nextReconcileAt`, `reconcileError` |

Each agent's `lastReportedIp` is copied to the column of its family. Empty or unrecognised values are not copied. `lastReportedIp` keeps its value and is still updated, so the previous release can read it.

## Upgrade with Docker Compose

```bash
# 1. Back up
docker compose exec pulsedns sqlite3 /app/data/pulsedns.db ".backup /app/data/before-upgrade.db"

# 2. Update the source and rebuild (or "docker compose pull" when using the published image)
git pull
docker compose up -d --build

# 3. Check
curl -fsS http://localhost:3000/api/health
docker compose exec pulsedns node scripts/migrate.js status
```

## Replace the encryption key

PulseDNS does not start when `ENCRYPTION_KEY` is missing, shorter than 32 characters, or a published example value. Earlier releases accepted all of these. Stored credentials must be moved to the new key; replacing it in `.env` alone makes them unreadable.

```bash
# 1. Back up
docker compose exec pulsedns sqlite3 /app/data/pulsedns.db ".backup /app/data/before-rekey.db"

# 2. Get the new release, then stop the old one
docker compose build          # or "docker compose pull" when using the published image
docker compose stop pulsedns

# 3. Write down the old ENCRYPTION_KEY, then set a new one in .env. Also set ADMIN_PASSWORD if it is missing
openssl rand -hex 32

# 4. Re-encrypt. Leave out "-e ..." if the key was missing or the example value
docker compose run --rm -e OLD_ENCRYPTION_KEY='the old key' pulsedns node scripts/reencrypt.js

# 5. Start
docker compose up -d
```

With `docker run`, step 4 is `docker run --rm --env-file .env -e OLD_ENCRYPTION_KEY='the old key' -v "$(pwd)/pulsedns-data:/app/data" <image> node scripts/reencrypt.js`. Without Docker, stop the service, run `npm run db:migrate` and then `OLD_ENCRYPTION_KEY='the old key' npm run db:reencrypt`.

The script changes the Cloudflare token and the Discord webhook in one transaction. Values already on the new key are skipped, so it can be run again. If one value cannot be decrypted, it changes nothing and exits with code 1. If the old key is lost, start with the new key and enter the Cloudflare token and the webhook again in the dashboard.

Anyone with a copy of the database could read secrets protected by an example key. If a copy or backup may have left the machine, create a new Cloudflare token and webhook as well. Delete `before-rekey.db` when everything works.

## Roll back

The database now uses SQLite's WAL mode, which earlier releases can read. After replacing the encryption key, keep the new key when going back. The previous release ignores the new columns, so it can run on the upgraded database: check out the previous commit, or select the previous image tag, and run `docker compose up -d` again.

To also restore the data from before the upgrade:

```bash
docker compose stop pulsedns
docker compose run --rm --entrypoint sh pulsedns -c \
  'cp /app/data/before-upgrade.db /app/data/pulsedns.db && rm -f /app/data/pulsedns.db-wal /app/data/pulsedns.db-shm'
docker compose up -d
```

Changes made after the backup are lost.
