# PulseDNS

<p align="center">
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/ci.yml"><img src="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/ci.yml/badge.svg" alt="CI/CD Pipeline" /></a>
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/security.yml"><img src="https://github.com/sudo-baoz/DDNS-Dashbroad/actions/workflows/security.yml/badge.svg" alt="Security Analysis" /></a>
  <a href="https://github.com/sudo-baoz/DDNS-Dashbroad/pkgs/container/ddns-dashbroad"><img src="https://img.shields.io/badge/GHCR-Docker%20Image-blue?logo=docker" alt="GHCR Docker Image" /></a>
</p>

**PulseDNS keeps your domain pointing home.** When your internet provider changes your address, it updates your Cloudflare DNS records, and shows you what happened. It is self-hosted, runs in one container, and also covers machines on other networks.

<p align="center">
  <img src="screenshots/dashboard_1440px.png" alt="PulseDNS overview: health, key figures, the path from each address to its DNS records, and the public address" width="900" />
</p>

<p align="center"><sub>All screenshots show invented demonstration data.</sub></p>

## What it does

- **Updates Cloudflare records** (A and AAAA) when an address changes, and makes no write request when it does not. Records changed elsewhere are noticed and restored.
- **Runs without a browser.** The scheduler works in the server; closing the dashboard changes nothing.
- **Covers other networks.** A small agent on a remote machine reports its own IPv4 and IPv6 address.
- **Says what is wrong.** One overall state, every cause under it, and a link to where it can be fixed.
- **Reports to Discord**, with quiet hours, a cooldown, digests and a delivery history.
- **Protects credentials.** Provider tokens are encrypted with AES-256-GCM, agent tokens are stored as SHA-256 hashes, and the dashboard is protected by a password.

PulseDNS is made for private networks: a LAN, Tailscale, or a reverse proxy with HTTPS. One admin password protects the dashboard. Read [Security](SECURITY.md) before exposing it. Cloudflare is the only supported DNS provider today.

## Quick start with Docker

```bash
git clone https://github.com/sudo-baoz/DDNS-Dashbroad.git
cd DDNS-Dashbroad
cp .env.example .env
openssl rand -hex 32          # put the result in .env as ENCRYPTION_KEY
nano .env                     # also set ADMIN_PASSWORD, at least 12 characters
docker compose up -d --build
```

Open [http://localhost:3000](http://localhost:3000) sign in, and choose **Start setup**. To use another host name than `localhost`, a private IP address, `*.local` or `*.home.arpa`, add it to `TRUSTED_HOSTS` in `.env`. You need a Cloudflare API token with `Zone:Read` and `DNS:Edit`.

The database is `./data/pulsedns.db`. PulseDNS does not start without a real `ENCRYPTION_KEY` and `ADMIN_PASSWORD`. Keep the key: without it, stored credentials cannot be read. Upgrading an installation that used the example key or none? [Replace the key](docs/DATABASE-UPGRADE.md#replace-the-encryption-key) first. A prebuilt image is at `ghcr.io/sudo-baoz/ddns-dashbroad`. More in [Docker deployment](docs/DOCKER-DEPLOYMENT.md).

## A look around

### Update path

The overview draws how each address reaches DNS: the source, the scheduler, the provider and the records. A broken step is marked where it breaks.

<p align="center">
  <img src="screenshots/interactions/topology_details.png" alt="Update path with the details of one step open" width="800" />
</p>

### Records and jobs

<p align="center">
  <img src="screenshots/records_1440px.png" alt="DNS records with search, filters and bulk selection" width="430" />
  <img src="screenshots/jobs_1440px.png" alt="DDNS jobs with source, interval, last result and next run" width="430" />
</p>

### Remote agents

<p align="center">
  <img src="screenshots/agents_1440px.png" alt="Remote agents with online state and last addresses" width="430" />
  <img src="screenshots/interactions/agent_details.png" alt="Details of a remote agent" width="430" />
</p>

### Analytics and activity

<p align="center">
  <img src="screenshots/analytics_1440px.png" alt="Analytics with runs, success rate and run time over seven days" width="430" />
  <img src="screenshots/activity_1440px.png" alt="Activity log with filters" width="430" />
</p>

### Notifications

<p align="center">
  <img src="screenshots/notifications_1440px.png" alt="Discord settings with a live message preview" width="800" />
</p>

### Light theme

<p align="center">
  <img src="screenshots/light/dashboard_1440px.png" alt="Overview in the light theme" width="430" />
  <img src="screenshots/light/analytics_1440px.png" alt="Analytics in the light theme" width="430" />
</p>

### On a phone

<p align="center">
  <img src="screenshots/dashboard_390px.png" alt="Overview on a phone" width="200" />
  <img src="screenshots/records_390px.png" alt="DNS records on a phone" width="200" />
  <img src="screenshots/interactions/mobile_navigation.png" alt="Navigation sheet on a phone" width="200" />
  <img src="screenshots/light/jobs_390px.png" alt="DDNS jobs on a phone in the light theme" width="200" />
</p>

`Ctrl K` finds anything and runs commands. The eye button hides addresses before you share your screen. Every page and its rules are described in [V2 Interface](docs/UI-V2.md).

## Remote agents

Open **Remote agents → Add agent** to create a token, then run one of the two clients on the other machine. They behave the same.

```bash
# Bash and curl
PULSEDNS_URL="https://ddns.example.com" AGENT_TOKEN="pulse_your_secret_token" ./scripts/pulsedns-agent.sh

# Python 3, no packages
PULSEDNS_URL="https://ddns.example.com" AGENT_TOKEN="pulse_your_secret_token" python3 ./scripts/pulsedns-agent.py
```

`IP_MODE=dual` reports IPv4 and IPv6 in one run; the default is `ipv4`. To report every five minutes with cron:

```cron
*/5 * * * * AGENT_TOKEN="pulse_your_secret_token" PULSEDNS_URL="https://ddns.example.com" /usr/local/bin/pulsedns-agent.sh >/dev/null
```

Only stdout is discarded, so cron can still report errors. Settings, exit codes and the API are in [Remote Agent](docs/REMOTE-AGENT.md).

## Development

Requires Node.js 20.19 or newer. The Docker image and CI use Node.js 24.

```bash
cp .env.example .env
openssl rand -hex 32          # put the result in .env as ENCRYPTION_KEY, and set ADMIN_PASSWORD
npm ci
npx prisma generate
npm run db:migrate
npm run dev
```

### Tests

```bash
npm test                       # unit and integration
npx playwright install         # once
npm run test:e2e               # builds, then runs the browser flows
npm run test:ui                # navigation, overview, keyboard, themes
npm run test:responsive        # 12 viewports
npm run test:a11y              # axe-core
npm run test:visual:docker     # compares with approved images, needs Docker
npm run verify                 # everything except the last one
```

No test contacts Cloudflare, Discord or a real domain. To make the screenshots again:

```bash
npm run build && npm run screenshots
```

## Documentation

- [V2 Interface](docs/UI-V2.md) and [changelog](docs/UI-V2-CHANGELOG.md)
- [Design System](docs/DESIGN-SYSTEM.md)
- [Docker deployment](docs/DOCKER-DEPLOYMENT.md) and [deployment guide](DEPLOYMENT.md)
- [Remote Agent](docs/REMOTE-AGENT.md)
- [Database upgrade and rollback](docs/DATABASE-UPGRADE.md)
- [Security](SECURITY.md)
- [Architecture](ARCHITECTURE.md)
- [Testing](TESTING.md) and [Interface Testing](docs/UI-TESTING.md)
- [CI/CD pipeline](docs/CI-CD.md)
- [Bug fix report](docs/BUGFIX-REPORT.md)

## License

[MIT](LICENSE)
