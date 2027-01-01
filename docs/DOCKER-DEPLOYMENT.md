# PulseDNS Docker Production Deployment Guide

This guide covers deploying PulseDNS using the pre-built, verified multi-architecture Docker images published to **GitHub Container Registry (GHCR)**.

> **Homelab Security Architecture**: PulseDNS is a single-instance dashboard for trusted networks. It is protected by one admin password (`ADMIN_PASSWORD`). Deploy within a private LAN (RFC 1918), Tailscale / WireGuard VPN mesh, or behind an authenticated reverse proxy (e.g., Traefik, Caddy, Authelia). Do not publish it on a public IP over plain HTTP: the password and the session would be readable on the way.

---

## 1. Quick Start with Docker Run

Run the verified production image directly:

```bash
# 1. Create a persistent data directory for SQLite
mkdir -p ./pulsedns-data

# 2. Create the encryption key and the admin password once. Without quotes: docker would make them part of the value
[ -e .env ] || (umask 077; printf 'ENCRYPTION_KEY=%s\nADMIN_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 16)" > .env)

# 3. Run the container (binding to 127.0.0.1 for local/reverse-proxy access)
docker run -d \
  --name pulsedns \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v "$(pwd)/pulsedns-data:/app/data" \
  --env-file .env \
  -e NODE_ENV="production" \
  -e PORT="3000" \
  -e DATABASE_URL="file:/app/data/pulsedns.db" \
  -e ENABLE_WORKER="true" \
  ghcr.io/sudo-baoz/ddns-dashbroad:latest
```

Keep `.env`. Stored credentials cannot be read without the key in it, and every new container needs the same one.

> **Started with an earlier version of this guide?** It generated the key on the command line, so the key exists only inside the container. Save it **before** removing the container:
> `docker exec pulsedns printenv | grep '^ENCRYPTION_KEY=' > .env`
> Then add a line `ADMIN_PASSWORD=` with a password of at least 12 characters.

Open your browser at `http://localhost:3000` and sign in with the `ADMIN_PASSWORD` from `.env`.

---

## 2. Production Deployment with Docker Compose

For homelabs, home servers, or private infrastructure, using `docker-compose.yml` is the recommended standard.

### 2.1 Prepare `docker-compose.yml`

```yaml
version: '3.8'

services:
  pulsedns:
    image: ghcr.io/sudo-baoz/ddns-dashbroad:latest
    container_name: pulsedns
    restart: unless-stopped
    ports:
      # Bind to localhost (127.0.0.1) or your private LAN interface
      - "${HOST_BIND:-127.0.0.1}:${PORT:-3000}:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATABASE_URL=file:/app/data/pulsedns.db
      - ENCRYPTION_KEY=${ENCRYPTION_KEY}
      - ADMIN_PASSWORD=${ADMIN_PASSWORD}
      - ENABLE_WORKER=true
      - DNS_RECONCILE_INTERVAL_MINUTES=${DNS_RECONCILE_INTERVAL_MINUTES:-30}
      - LOG_RETENTION_DAYS=${LOG_RETENTION_DAYS:-90}
      - TRUSTED_HOSTS=${TRUSTED_HOSTS:-}
      - TRUSTED_ORIGINS=${TRUSTED_ORIGINS:-}
    volumes:
      - pulsedns_data:/app/data
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:3000/api/health || exit 1"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 15s

volumes:
  pulsedns_data:
    driver: local
```

### 2.2 Create `.env`

Generate an AES-256 encryption key for secure storage of your Cloudflare tokens. Do this once: the commands replace an existing `.env` and the key in it.

```bash
# Generate 32-byte (64 hex characters) encryption key
ENCRYPTION_KEY=$(openssl rand -hex 32)

cat <<EOF > .env
ENCRYPTION_KEY=${ENCRYPTION_KEY}
ADMIN_PASSWORD=$(openssl rand -hex 16)
PORT=3000
HOST_BIND=127.0.0.1
# Needed for every host name other than localhost, private IP addresses, *.local and *.home.arpa
# TRUSTED_HOSTS=ddns.homelab.lan
EOF

# Restrict file permissions
chmod 600 .env
```

### 2.3 Start the Service

```bash
docker compose pull
docker compose up -d
```

Check logs and health status:

```bash
docker compose logs -f pulsedns
docker compose ps
```

The container entrypoint automatically adjusts volume permissions on `/app/data` and drops privileges to user `node` (UID 1000) for least-privilege runtime security.

---

## 3. Reverse Proxy & Network Access

Place PulseDNS behind a reverse proxy for TLS encryption.

- Add the public name to `TRUSTED_HOSTS` in `.env` (here `ddns.homelab.lan`). Without it every request, including agent reports, is answered with 403.
- The proxy must pass the original `Host` header on, as both examples do. `X-Forwarded-Host` is ignored. If the proxy cannot do that, list the full origin: `TRUSTED_HOSTS=https://ddns.homelab.lan`.
- Another container that calls `http://pulsedns:3000` needs `pulsedns` in `TRUSTED_HOSTS` too.

### Caddy Example
```caddy
ddns.homelab.lan {
    reverse_proxy localhost:3000
}
```

### Nginx Example
```nginx
server {
    listen 80;
    server_name ddns.homelab.lan;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ddns.homelab.lan;

    ssl_certificate /etc/letsencrypt/live/ddns.homelab.lan/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ddns.homelab.lan/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Upgrading to New Releases

PulseDNS container images are versioned with semantic release tags and `:latest`.

Database migrations run automatically when the container starts. Back up first; see [Database Upgrade & Rollback](DATABASE-UPGRADE.md).

Since the release with a login, `ADMIN_PASSWORD` must be set in `.env` before upgrading, and custom host names must be listed in `TRUSTED_HOSTS`. If you keep your own `docker-compose.yml`, add both variables to its `environment`.

Releases that refuse unsafe keys exit at startup if `ENCRYPTION_KEY` is missing, an example value or shorter than 32 characters. In that case, [replace the key](DATABASE-UPGRADE.md#replace-the-encryption-key) as part of the upgrade.

To update your running installation:

```bash
# 1. Pull the newest image
docker compose pull

# 2. Recreate container
docker compose up -d --remove-orphans

# 3. Clean up older unused image layers
docker image prune -f
```

---

## 5. Backup & Disaster Recovery

PulseDNS stores all configuration, encrypted provider tokens, DNS zones, and sync history in a single SQLite database file:

- **Location**: `/app/data/pulsedns.db` (or volume `pulsedns_data`).

### Backup:
```bash
# Safe atomic SQLite backup
docker compose exec pulsedns sqlite3 /app/data/pulsedns.db ".backup /app/data/pulsedns_backup.db"
```

### Restore:
```bash
docker compose stop pulsedns
docker compose run --rm --entrypoint sh pulsedns -c \
  'cp /app/data/pulsedns_backup.db /app/data/pulsedns.db && rm -f /app/data/pulsedns.db-wal /app/data/pulsedns.db-shm'
docker compose up -d
```

The backup is readable only with the `ENCRYPTION_KEY` that was in use when it was made.
