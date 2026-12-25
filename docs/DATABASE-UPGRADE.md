# Database Upgrade & Rollback

Migrations run automatically when the Docker container starts. Without Docker, run `npm run db:migrate`. Never use `prisma migrate reset` or `prisma db push` on a database you want to keep.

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

## Roll back

The previous release ignores the new columns, so it can run on the upgraded database: check out the previous commit, or select the previous image tag, and run `docker compose up -d` again.

To also restore the data from before the upgrade:

```bash
docker compose stop pulsedns
docker compose run --rm --entrypoint sh pulsedns -c \
  'cp /app/data/before-upgrade.db /app/data/pulsedns.db && rm -f /app/data/pulsedns.db-wal /app/data/pulsedns.db-shm'
docker compose up -d
```

Changes made after the backup are lost.
