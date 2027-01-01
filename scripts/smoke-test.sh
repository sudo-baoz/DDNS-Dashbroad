#!/usr/bin/env bash
# ==============================================================================
# PulseDNS Docker Container Smoke Test & Runtime Verification
# Tests fresh startup, container restart, and upgrade from pre-migration database
# ==============================================================================
set -euo pipefail

IMAGE_NAME="${1:-pulsedns:local-test}"
HOST_PORT="${2:-3055}"
CONTAINER_NAME="pulsedns-smoke-${HOST_PORT}"
TEST_DATA_DIR_FRESH="/tmp/pulsedns-smoke-fresh-${HOST_PORT}"
TEST_DATA_DIR_UPGRADE="/tmp/pulsedns-smoke-upgrade-${HOST_PORT}"
MAX_RETRIES=30
RETRY_INTERVAL=1
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

ADMIN_PASSWORD="smoke-test-password"
COOKIES="$(mktemp)"

echo "========================================================"
echo "Starting PulseDNS Comprehensive Container Smoke Test"
echo "Image: ${IMAGE_NAME}"
echo "Port: ${HOST_PORT}"
echo "Container: ${CONTAINER_NAME}"
echo "========================================================"

# curl with the session cookie and the headers every change needs
api() {
  curl -fsS -b "${COOKIES}" -H "Content-Type: application/json" -H "Origin: http://localhost:${HOST_PORT}" "$@"
}
api_code() {
  curl -s -b "${COOKIES}" -o /dev/null -w "%{http_code}" "$@"
}

wait_until_healthy() {
  for i in $(seq 1 "${MAX_RETRIES}"); do
    if curl -fs -o /dev/null "http://localhost:${HOST_PORT}/api/health"; then
      echo ">>> Healthy on attempt ${i}"
      return 0
    fi
    sleep "${RETRY_INTERVAL}"
  done
  echo "ERROR: Container did not become healthy: $1"
  docker logs "${CONTAINER_NAME}"
  exit 1
}

# Fail unless the agents API output contains the given text
expect_agents() {
  local agents
  agents=$(api "http://localhost:${HOST_PORT}/api/agent/tokens")
  if [[ "${agents}" != *"$1"* ]]; then
    echo "ERROR: expected $1 $2, got: ${agents}"
    docker logs "${CONTAINER_NAME}"
    exit 1
  fi
  echo ">>> Verified $1 $2"
}

# Cleanup function on script exit
cleanup() {
  echo ""
  echo ">>> Cleaning up test container: ${CONTAINER_NAME}..."
  docker stop "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  docker run --rm -v /tmp:/tmp alpine rm -rf "${TEST_DATA_DIR_FRESH}" "${TEST_DATA_DIR_UPGRADE}" >/dev/null 2>&1 || \
    rm -rf "${TEST_DATA_DIR_FRESH}" "${TEST_DATA_DIR_UPGRADE}" >/dev/null 2>&1 || true
  rm -f "${COOKIES}"
  echo ">>> Cleanup complete."
}
trap cleanup EXIT

docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true

# ------------------------------------------------------------------------------
# TEST 1: Fresh Database Volume Startup
# ------------------------------------------------------------------------------
echo ""
echo ">>> [TEST 1] Testing fresh database volume startup..."
mkdir -p "${TEST_DATA_DIR_FRESH}"

echo ">>> Launching container with fresh volume..."
docker run -d \
  --name "${CONTAINER_NAME}" \
  -p "${HOST_PORT}:3000" \
  -v "${TEST_DATA_DIR_FRESH}:/app/data" \
  -e PORT="3000" \
  -e HOSTNAME="0.0.0.0" \
  -e NODE_ENV="production" \
  -e ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" \
  -e ADMIN_PASSWORD="${ADMIN_PASSWORD}" \
  -e DATABASE_URL="file:/app/data/pulsedns.db" \
  -e ENABLE_WORKER="true" \
  "${IMAGE_NAME}"

echo ">>> Polling health endpoint http://localhost:${HOST_PORT}/api/health..."
HEALTHY=0
for i in $(seq 1 "${MAX_RETRIES}"); do
  HTTP_CODE=$(curl -s -o /tmp/health_response.json -w "%{http_code}" "http://localhost:${HOST_PORT}/api/health" || true)
  if [ "${HTTP_CODE}" = "200" ]; then
    echo ">>> Health check succeeded on attempt ${i} (HTTP 200)"
    cat /tmp/health_response.json
    echo ""
    HEALTHY=1
    break
  fi
  sleep "${RETRY_INTERVAL}"
done

if [ "${HEALTHY}" -ne 1 ]; then
  echo "ERROR: Container failed to become healthy on fresh startup."
  docker logs "${CONTAINER_NAME}"
  exit 1
fi

# Nothing is readable before signing in, or under a foreign host name
[ "$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:${HOST_PORT}/api/records")" = "401" ] \
  && [ "$(curl -s -o /dev/null -w "%{http_code}" -H "Host: evil.attacker.com" "http://localhost:${HOST_PORT}/")" = "403" ] \
  || { echo "ERROR: the dashboard is readable without signing in or under a foreign host"; exit 1; }
api -c "${COOKIES}" -X POST "http://localhost:${HOST_PORT}/api/auth/login" -d "{\"password\":\"${ADMIN_PASSWORD}\"}"
echo ""
echo ">>> Access is refused without a session, and signing in works"

# Verify root page
ROOT_CODE=$(api_code "http://localhost:${HOST_PORT}/" || true)
if [ "${ROOT_CODE}" = "200" ]; then
  echo ">>> Root page loaded (HTTP 200)"
else
  echo "ERROR: Root page returned unexpected HTTP status: ${ROOT_CODE}"
  docker logs "${CONTAINER_NAME}"
  exit 1
fi

# Verify every V2 page, and the styles, scripts and fonts they load
for page in domains records jobs agents analytics activity notifications integrations settings onboarding; do
  api -o /dev/null "http://localhost:${HOST_PORT}/${page}" || { echo "ERROR: /${page} did not load"; exit 1; }
done
ROOT_HTML=$(api "http://localhost:${HOST_PORT}/")
ASSETS=$(grep -oE '/_next/static/[^"\\ ]+\.(css|js)' <<<"${ROOT_HTML}" | sort -u)
STYLES=$(grep '\.css$' <<<"${ASSETS}")
FONTS=$(for css in ${STYLES}; do api "http://localhost:${HOST_PORT}${css}"; done | grep -oE 'media/[^)"]+\.woff2' | sort -u | sed 's#^#/_next/static/#')
for asset in ${ASSETS} ${FONTS:?"ERROR: the styles name no font"}; do
  api -o /dev/null "http://localhost:${HOST_PORT}${asset}" || { echo "ERROR: ${asset} is missing"; exit 1; }
done
echo ">>> Every page loads, with $(wc -w <<<"${ASSETS} ${FONTS}" | tr -d ' ') styles, scripts and fonts"

# Verify dashboard stats endpoint
STATS_CODE=$(api_code "http://localhost:${HOST_PORT}/api/dashboard/stats" || true)
if [ "${STATS_CODE}" = "200" ]; then
  echo ">>> Dashboard stats API verified accessible (HTTP 200)"
else
  echo "ERROR: Dashboard API returned unexpected HTTP status: ${STATS_CODE}"
  docker logs "${CONTAINER_NAME}"
  exit 1
fi

# Verify /api/auth/me is removed (HTTP 404)
AUTH_CODE=$(api_code "http://localhost:${HOST_PORT}/api/auth/me" || true)
if [ "${AUTH_CODE}" = "404" ]; then
  echo ">>> /api/auth/me confirmed absent (HTTP 404)"
else
  echo "WARNING: /api/auth/me returned HTTP ${AUTH_CODE}"
fi

# Verify /api/notifications/settings endpoint accessible
NOTIF_CODE=$(curl -s -b "${COOKIES}" -o /tmp/notif_settings.json -w "%{http_code}" "http://localhost:${HOST_PORT}/api/notifications/settings" || true)
if [ "${NOTIF_CODE}" = "200" ]; then
  echo ">>> /api/notifications/settings verified accessible (HTTP 200)"
  cat /tmp/notif_settings.json
  echo ""
else
  echo "ERROR: Notification settings API returned HTTP ${NOTIF_CODE}"
  docker logs "${CONTAINER_NAME}"
  exit 1
fi

# Report both address families through the API, then check they persist
AGENT_TOKEN=$(api -X POST "http://localhost:${HOST_PORT}/api/agent/tokens" \
  -d '{"name":"smoke-agent"}' | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
curl -fsS -X POST "http://localhost:${HOST_PORT}/api/agent/update" \
  -H "Authorization: Bearer ${AGENT_TOKEN}" -H "Content-Type: application/json" \
  -d '{"ipv4":"192.0.2.10","ipv6":"2001:db8::10"}' | grep -q '"status":"NO_JOBS"'
expect_agents '"lastReportedIPv4":"192.0.2.10"' "after the dual-stack report"
expect_agents '"lastReportedIPv6":"2001:db8::10"' "after the dual-stack report"

# The scheduler must be running without any browser connected
WORKER_LIVE=0
for i in $(seq 1 "${MAX_RETRIES}"); do
  if api "http://localhost:${HOST_PORT}/api/health" | grep -q '"worker":"active"'; then
    WORKER_LIVE=1
    break
  fi
  sleep "${RETRY_INTERVAL}"
done
LOGS=$(docker logs "${CONTAINER_NAME}" 2>&1)
if [ "${WORKER_LIVE}" -ne 1 ] || [[ "${LOGS}" != *"Notification queue delivery worker started"* ]]; then
  echo "ERROR: Background scheduler or notification worker is not running."
  docker logs "${CONTAINER_NAME}"
  exit 1
fi
echo ">>> Scheduler and notification worker are running"

# ------------------------------------------------------------------------------
# TEST 2: Container Restart & Migration Idempotency
# ------------------------------------------------------------------------------
echo ""
echo ">>> [TEST 2] Testing container restart & migration idempotency..."
docker restart "${CONTAINER_NAME}"

wait_until_healthy "after restart"
expect_agents '"lastReportedIPv6":"2001:db8::10"' "after restart"
echo ">>> Container restart verified successfully."

# Recreate the container on the same volume
docker rm -f "${CONTAINER_NAME}" >/dev/null
docker run -d \
  --name "${CONTAINER_NAME}" \
  -p "${HOST_PORT}:3000" \
  -v "${TEST_DATA_DIR_FRESH}:/app/data" \
  -e ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" \
  -e ADMIN_PASSWORD="${ADMIN_PASSWORD}" \
  "${IMAGE_NAME}"
wait_until_healthy "after being recreated"
expect_agents '"lastReportedIPv4":"192.0.2.10"' "after recreating the container"

# The image must still contain everything the key replacement needs
docker stop "${CONTAINER_NAME}" >/dev/null
docker run --rm -v "${TEST_DATA_DIR_FRESH}:/app/data" \
  -e ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e OLD_ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" \
  "${IMAGE_NAME}" node scripts/reencrypt.js
echo ">>> The re-encryption script runs in the image"
if docker run --rm --entrypoint sh "${IMAGE_NAME}" -c 'ls node_modules/eslint node_modules/@playwright .env .env.* prisma/*.db 2>/dev/null' | grep -q .; then
  echo "ERROR: the image contains development packages, .env files or databases"
  exit 1
fi

# Stop and remove container for Test 3
docker stop "${CONTAINER_NAME}" >/dev/null 2>&1
docker rm -f "${CONTAINER_NAME}" >/dev/null 2>&1

# The image must refuse to run without a key, and contain a working re-encryption script
if timeout 60 docker run --rm --name "${CONTAINER_NAME}" "${IMAGE_NAME}" >/tmp/pulsedns-no-key.log 2>&1 \
  || ! grep -q "Not starting: ENCRYPTION_KEY is not set" /tmp/pulsedns-no-key.log; then
  echo "ERROR: the container did not stop because of the missing ENCRYPTION_KEY"
  cat /tmp/pulsedns-no-key.log
  exit 1
fi
docker run --rm -v "${TEST_DATA_DIR_FRESH}:/app/data" \
  -e ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" \
  -e ADMIN_PASSWORD="${ADMIN_PASSWORD}" \
  "${IMAGE_NAME}" node scripts/reencrypt.js | grep "Done: 0 re-encrypted"
echo ">>> A missing key is refused and the re-encryption script runs in the image"

# ------------------------------------------------------------------------------
# TEST 3: Upgrade Migration from Pre-Migration Database (with User & Session rows)
# ------------------------------------------------------------------------------
echo ""
echo ">>> [TEST 3] Testing upgrade migration from pre-migration database..."
mkdir -p "${TEST_DATA_DIR_UPGRADE}"

# Seed pre-migration database with legacy User and Session data
if [ -f "${REPO_DIR}/backups/pulsedns_pre_migration.db" ]; then
  echo ">>> Seeding test volume with pre-migration database..."
  cp "${REPO_DIR}/backups/pulsedns_pre_migration.db" "${TEST_DATA_DIR_UPGRADE}/pulsedns.db"
else
  echo ">>> Creating synthetic pre-migration database..."
  # The original release's real schema, with rows for the login tables and one agent per IP family
  {
    cat "${REPO_DIR}/prisma/migrations/20261025000000_init/migration.sql"
    cat <<'SQL'
INSERT INTO User VALUES ('u1', 'admin', 'hash', datetime('now'), datetime('now'));
INSERT INTO Session VALUES ('s1', 'u1', 'tok1', datetime('now'), datetime('now'));
INSERT INTO RemoteAgent (id, name, tokenHash, lastReportedIp, updatedAt) VALUES
  ('a4', 'agent4', 'hash4', '192.0.2.44', 1750000000000),
  ('a6', 'agent6', 'hash6', '2001:db8::66', 1750000000000),
  ('a0', 'agent0', 'hash0', NULL, 1750000000000);
INSERT INTO ApplicationSettings (id, updatedAt) VALUES ('default', 1750000000000);
SQL
  } | docker run --rm -i -v "${TEST_DATA_DIR_UPGRADE}:/app/data" --entrypoint sqlite3 "${IMAGE_NAME}" /app/data/pulsedns.db
fi

echo ">>> Launching container with pre-migration volume..."
docker run -d \
  --name "${CONTAINER_NAME}" \
  -p "${HOST_PORT}:3000" \
  -v "${TEST_DATA_DIR_UPGRADE}:/app/data" \
  -e PORT="3000" \
  -e HOSTNAME="0.0.0.0" \
  -e NODE_ENV="production" \
  -e ENCRYPTION_KEY="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" \
  -e ADMIN_PASSWORD="${ADMIN_PASSWORD}" \
  -e DATABASE_URL="file:/app/data/pulsedns.db" \
  -e ENABLE_WORKER="true" \
  "${IMAGE_NAME}"

wait_until_healthy "after upgrading the previous schema"
if [ ! -f "${REPO_DIR}/backups/pulsedns_pre_migration.db" ]; then
  expect_agents '"lastReportedIPv4":"192.0.2.44"' "after migrating a legacy IPv4 agent"
  expect_agents '"lastReportedIPv6":"2001:db8::66"' "after migrating a legacy IPv6 agent"
fi

# Verify container logs do NOT contain prisma data loss warning
CONTAINER_LOGS=$(docker logs "${CONTAINER_NAME}" 2>&1)
if echo "${CONTAINER_LOGS}" | grep -qi "accept-data-loss"; then
  echo "ERROR: Container startup emitted Prisma data-loss warning!"
  echo "${CONTAINER_LOGS}"
  exit 1
fi
echo ">>> Confirmed: No '--accept-data-loss' warnings emitted during startup."

echo "========================================================"
echo "PulseDNS All Smoke Tests PASSED SUCCESSFULLY!"
echo "========================================================"
exit 0
