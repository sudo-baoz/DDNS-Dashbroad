# PulseDNS — Production-Ready DDNS Management Dashboard

<p align="center">
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/ci.yml"><img src="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/ci.yml/badge.svg" alt="CI/CD Pipeline" /></a>
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/security.yml"><img src="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/security.yml/badge.svg" alt="Security Analysis" /></a>
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/pkgs/container/ddns-dashbroad"><img src="https://img.shields.io/badge/GHCR-Docker%20Image-blue?logo=docker" alt="GHCR Docker Image" /></a>
</p>

<p align="center">
  <img src="screenshots/dashboard_1440px.png" alt="PulseDNS Operational Dashboard" width="850" />
</p>

**PulseDNS** is a modern, self-hosted Dynamic DNS (DDNS) management platform designed for homelabs, Linux VPS instances, and enterprise edge infrastructure. Built with Next.js 14 App Router, TypeScript, Tailwind CSS, and Prisma ORM, it features seamless **Cloudflare DNS v4** integration, an autonomous background scheduler, and a secure Remote Agent architecture.

---

## Key Highlights

- **Real Cloudflare Integration**: Powered by official Cloudflare v4 REST APIs using scoped least-privilege tokens (`Zone:Read`, `DNS:Edit`).
- **Autonomous DDNS Engine**: Operates continuously in the background even when browser tabs are closed. Checks IP changes and avoids unnecessary DNS API calls when your IP is unchanged.
- **Dual Source Modes**:
  - **Mode 1 — Server Outbound IP**: Dashboard worker automatically detects its own public IPv4 and IPv6 via redundant fallback mirrors (`ipify`, `icanhazip`, `ifconfig.me`).
  - **Mode 2 — Remote Agent / Client**: Designed for VPS deployments. Home servers or routers securely report their local public IP via cryptographically hashed bearer tokens.
- **Homelab Security & Frictionless Access**: Designed for private trusted networks (LAN / Tailscale / Reverse Proxy) with instant dashboard access—no login or registration required. Provider tokens remain strictly encrypted at rest with **AES-256-GCM**, remote agent reporting is cryptographically authenticated with SHA-256 tokens, and state changes are guarded with Origin & CSRF validation.
- **Provider Plugin Architecture**: Clean adapter layer with Cloudflare DNS fully operational, and DuckDNS, No-IP, Dynu, Namecheap, Google Cloud DNS, AWS Route 53, and Custom Webhook adapters staged for future releases.
- **Comprehensive Observability**: Real-time IP telemetry, Recharts update activity latency graphs, structured audit logging, and Docker container healthchecks (`/api/health`).

---

## Quick Start (Local Development)

### Prerequisites
- Node.js 18+ (tested on Node 20 & 24)
- npm or pnpm

### Installation
```bash
# 1. Clone or enter directory
cd DDNS-Dashbroad

# 2. Configure environment
cp .env.example .env

# 3. Install dependencies & initialize database
npm install
npx prisma generate
npm run db:migrate

# 4. Start the application
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000) to immediately access your Operational Overview dashboard.

---

## Production Docker Deployment

Deploying PulseDNS in a homelab or private server with Docker Compose takes seconds:

```bash
# 1. Clone repository and copy template
cp .env.example .env

# 2. Edit .env and set your 32-byte hex encryption key:
# openssl rand -hex 32
ENCRYPTION_KEY="your-generated-64-character-hex-encryption-key"

# 3. Launch with Docker Compose
docker compose up -d --build
```

Persistent SQLite data is safely stored in `./data/pulsedns.db`.

---

## Visual Tour

<p align="center">
  <img src="screenshots/integrations_1440px.png" alt="Integrations Catalog" width="410" />
  <img src="screenshots/activity_1440px.png" alt="Audit Logs & Activity Stream" width="410" />
</p>
<p align="center">
  <img src="screenshots/settings_1440px.png" alt="Settings & Remote Agents" width="410" />
  <img src="screenshots/records_1440px.png" alt="DNS Records Management" width="410" />
</p>

---

## Remote Agent Setup

When PulseDNS is hosted on a VPS, configure a home server to push its IP using either reference client:

### Bash Client
```bash
PULSEDNS_URL="https://ddns.example.com" \
AGENT_TOKEN="pulse_your_secret_token" \
./scripts/pulsedns-agent.sh
```

### Python 3 Client (Zero Dependencies)
```bash
PULSEDNS_URL="https://ddns.example.com" \
AGENT_TOKEN="pulse_your_secret_token" \
python3 ./scripts/pulsedns-agent.py
```

### Dual-Stack (IPv4 and IPv6)
Set `IP_MODE=dual` to report both addresses in one run, so a single agent can keep an A and an AAAA record current. `IP_MODE=ipv6` reports IPv6 only; the default is `ipv4`.

Both clients exit with code 0 only when no DNS update failed. The API contract, exit codes and all settings are described in [Remote Agent](docs/REMOTE-AGENT.md).

### Systemd Timer / Crontab Example
Errors go to stderr. Discard only stdout, so cron can report failures:
```cron
*/5 * * * * AGENT_TOKEN="pulse_your_secret_token" PULSEDNS_URL="https://ddns.example.com" /usr/local/bin/pulsedns-agent.sh >/dev/null
```

---

## Running the Automated Test Suite

PulseDNS includes full unit, integration, and Playwright end-to-end browser test suites:

```bash
# Run unit & integration tests (Vitest)
npm run test

# Build the app and run the end-to-end Playwright tests across Desktop and Mobile viewports
npx playwright install chromium
npm run test:e2e

# Capture responsive screenshots (1920px, 1440px, 768px, 390px, 375px)
npm run build && npm run screenshots
```

---

## Documentation Index

- [CI/CD Pipeline & GitHub Actions](docs/CI-CD.md)
- [Docker Production Deployment](docs/DOCKER-DEPLOYMENT.md)
- [Remote Agent: Dual-Stack, API Contract & Exit Codes](docs/REMOTE-AGENT.md)
- [Database Upgrade & Rollback](docs/DATABASE-UPGRADE.md)
- [Bug Fix Report](docs/BUGFIX-REPORT.md)
- [Architecture & Provider Plugins](ARCHITECTURE.md)
- [Production Deployment Guide](DEPLOYMENT.md)
- [Security Model & Threat Defenses](SECURITY.md)
- [Testing & Quality Verification](TESTING.md)

---

## License
MIT License. Built with pride for self-hosters and network engineers.
