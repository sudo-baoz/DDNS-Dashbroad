# PulseDNS — Deployment Guide

This guide covers production deployment scenarios for Docker Compose, standalone Linux VPS hosts, and reverse proxies (Nginx, Caddy, Cloudflare Tunnel).

---

## 1. Docker Compose Deployment (Recommended)

### Directory Structure
```
/opt/pulsedns/
├── docker-compose.yml
├── .env
└── data/
    └── pulsedns.db
```

### Installation Steps
```bash
# 1. Create deployment directory
sudo mkdir -p /opt/pulsedns/data
cd /opt/pulsedns

# 2. Download docker-compose.yml and .env.example
curl -sSL https://raw.githubusercontent.com/your-repo/DDNS-Dashbroad/main/docker-compose.yml -o docker-compose.yml
curl -sSL https://raw.githubusercontent.com/your-repo/DDNS-Dashbroad/main/.env.example -o .env

# 3. Generate AES-256 encryption key for token vault
ENCRYPTION_KEY=$(openssl rand -hex 32)

# Set encryption key in .env
sed -i "s/replace-with-64-char-hex-key-generate-via-openssl-rand-hex-32/$ENCRYPTION_KEY/" .env

# Set the admin password; write it down
sed -i "s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=$(openssl rand -hex 16)/" .env
grep ADMIN_PASSWORD .env

# 4. Launch container
docker compose up -d --build
```

### Checking Container Health
```bash
docker compose ps
docker compose logs -f pulsedns
curl http://localhost:3000/api/health
```

---

## 2. Reverse Proxy Configuration

PulseDNS natively handles HTTP in local environments and HTTPS behind TLS-terminating proxies. Add the public name to `TRUSTED_HOSTS` in `.env` (`TRUSTED_HOSTS=ddns.yourdomain.com`), otherwise every request is answered with 403. The proxy must pass the `Host` header on, as these examples do.

### Caddy (Recommended for Auto-HTTPS)
```caddy
ddns.yourdomain.com {
    reverse_proxy localhost:3000 {
        header_up X-Forwarded-For {remote_host}
        header_up X-Real-IP {remote_host}
    }
}
```

### Nginx
```nginx
server {
    listen 80;
    server_name ddns.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ddns.yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/ddns.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ddns.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

---

## 3. Standalone Linux VPS (Systemd)

If running without Docker directly on an Ubuntu/Debian server:

### 1. Build Application
```bash
git clone https://github.com/your-repo/DDNS-Dashbroad.git /opt/pulsedns
cd /opt/pulsedns
npm ci
cp .env.example .env
sed -i "s/replace-with-64-char-hex-key-generate-via-openssl-rand-hex-32/$(openssl rand -hex 32)/" .env
sed -i "s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=$(openssl rand -hex 16)/" .env
npm run db:migrate
npm run build
```

### 2. Create Systemd Service (`/etc/systemd/system/pulsedns.service`)
```ini
[Unit]
Description=PulseDNS Dynamic DNS Dashboard
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/pulsedns
ExecStart=/usr/bin/npm run start
Restart=always
RestartSec=10
EnvironmentFile=/opt/pulsedns/.env

[Install]
WantedBy=multi-user.target
```

### 3. Enable and Start
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now pulsedns
sudo systemctl status pulsedns
```

---

## 4. Backup & Disaster Recovery

Back up before every upgrade. See [Database Upgrade & Rollback](docs/DATABASE-UPGRADE.md).

All persistent data (user accounts, session history, encrypted tokens, synced zones, DDNS jobs, execution logs) is contained in the SQLite database file:

The database uses WAL: recent changes can be in `pulsedns.db-wal`, so copying only `pulsedns.db` while the server runs loses them. Use the command below.

### Backup Command
```bash
# Online backup using sqlite3 CLI
sqlite3 /opt/pulsedns/data/pulsedns.db ".backup '/opt/pulsedns/backups/pulsedns_$(date +%Y%m%d_%H%M%S).db'"
```

### Restore Command
```bash
docker compose stop pulsedns
cp /opt/pulsedns/backups/pulsedns_backup.db /opt/pulsedns/data/pulsedns.db
# Changes of the replaced database; SQLite must not apply them to the restored one
rm -f /opt/pulsedns/data/pulsedns.db-wal /opt/pulsedns/data/pulsedns.db-shm
docker compose start pulsedns
```
