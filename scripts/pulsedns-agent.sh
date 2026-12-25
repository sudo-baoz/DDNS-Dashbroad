#!/usr/bin/env bash
# ==============================================================================
# PulseDNS Reference Agent - Lightweight Bash Client
# Reports current public IP to your self-hosted PulseDNS Dashboard.
#
# Exit code 0: the report was accepted and no DNS job failed (including "no jobs bound").
# Exit code 1: anything else, so cron/systemd can alert. See docs/REMOTE-AGENT.md.
# ==============================================================================
set -euo pipefail

PULSEDNS_URL="${PULSEDNS_URL:-http://localhost:3000}"
PULSEDNS_URL="${PULSEDNS_URL%/}"
AGENT_TOKEN="${AGENT_TOKEN:-}"
CHECK_IPV6="${CHECK_IPV6:-false}"
PULSEDNS_TIMEOUT="${PULSEDNS_TIMEOUT:-30}"
IPV4_SERVICES="${IPV4_SERVICES:-https://api.ipify.org,https://icanhazip.com,https://ifconfig.me/ip}"
IPV6_SERVICES="${IPV6_SERVICES:-https://api6.ipify.org,https://ipv6.icanhazip.com}"

case "$CHECK_IPV6" in
  true | 1 | yes) IP_MODE="${IP_MODE:-ipv6}" ;;
  *) IP_MODE="${IP_MODE:-ipv4}" ;;
esac

fail() {
  echo "[PulseDNS Agent] ERROR: $*" >&2
  exit 1
}

if [ -z "$AGENT_TOKEN" ]; then
  echo "Error: AGENT_TOKEN environment variable is required." >&2
  echo "Usage: AGENT_TOKEN='pulse_xxx' PULSEDNS_URL='https://ddns.example.com' $0" >&2
  exit 1
fi
case "$IP_MODE" in
  ipv4 | ipv6 | dual) ;;
  *) fail "IP_MODE must be ipv4, ipv6 or dual, not '$IP_MODE'." ;;
esac

IPV4_PATTERN='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
IPV6_PATTERN='^[0-9A-Fa-f:]*:[0-9A-Fa-f:]*:[0-9A-Fa-f:.]*$'

# Print the first address from the comma-separated services that matches the pattern
detect_ip() {
  local pattern="$1" url ip
  local -a services
  IFS=',' read -ra services <<< "$2"
  for url in "${services[@]}"; do
    ip=$(curl -fsS -m 5 "$url" 2>/dev/null | tr -d '[:space:]') || continue
    if [[ "$ip" =~ $pattern ]]; then
      echo "$ip"
      return 0
    fi
  done
  return 0
}

echo "[PulseDNS Agent] Detecting public IP (mode: $IP_MODE)..."
IPV4=""
IPV6=""
[ "$IP_MODE" = "ipv6" ] || IPV4=$(detect_ip "$IPV4_PATTERN" "$IPV4_SERVICES")
[ "$IP_MODE" = "ipv4" ] || IPV6=$(detect_ip "$IPV6_PATTERN" "$IPV6_SERVICES")

MISSING=""
if [ "$IP_MODE" = "dual" ]; then
  if [ -n "$IPV4" ] && [ -n "$IPV6" ]; then
    PAYLOAD="{\"ipv4\": \"$IPV4\", \"ipv6\": \"$IPV6\"}"
  elif [ -n "$IPV4" ]; then
    PAYLOAD="{\"ipv4\": \"$IPV4\"}"
    MISSING="IPv6"
  elif [ -n "$IPV6" ]; then
    PAYLOAD="{\"ipv6\": \"$IPV6\"}"
    MISSING="IPv4"
  else
    fail "Could not detect a public IPv4 or IPv6 address. Nothing was reported."
  fi
elif [ -n "$IPV4$IPV6" ]; then
  # "ip" is understood by every server version
  PAYLOAD="{\"ip\": \"$IPV4$IPV6\"}"
elif [ "$IP_MODE" = "ipv6" ]; then
  fail "Could not detect a public IPv6 address. Nothing was reported."
else
  echo "[PulseDNS Agent] Could not reach public IP mirrors. Falling back to server-side socket detection."
  PAYLOAD="{}"
fi

[ "$PAYLOAD" = "{}" ] || echo "[PulseDNS Agent] Detected IP: $IPV4${IPV4:+${IPV6:+, }}$IPV6"
echo "[PulseDNS Agent] Sending update to $PULSEDNS_URL/api/agent/update..."

CURL_EXIT=0
RESPONSE=$(curl -sS -m "$PULSEDNS_TIMEOUT" -w '\n%{http_code}' -X POST "$PULSEDNS_URL/api/agent/update" \
  -H "Authorization: Bearer $AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD") || CURL_EXIT=$?
[ "$CURL_EXIT" -eq 0 ] || fail "Request failed (curl exit code $CURL_EXIT)."

HTTP_STATUS="${RESPONSE##*$'\n'}"
HTTP_BODY="${RESPONSE%$'\n'*}"
[ "$HTTP_STATUS" = "200" ] || fail "Server returned HTTP $HTTP_STATUS: ${HTTP_BODY:0:500}"

# Checked with patterns so that jq stays optional. Quotes inside JSON strings are escaped,
# so message text cannot imitate a field.
COMPACT=$(printf '%s' "$HTTP_BODY" | tr -d '[:space:]')
has() { [[ "$COMPACT" =~ $1 ]]; }

if ! has '^\{.*\}$' || { command -v jq >/dev/null 2>&1 && ! printf '%s' "$HTTP_BODY" | jq -e . >/dev/null 2>&1; }; then
  fail "Server returned invalid JSON."
fi
has '"jobsExecuted":\[' || fail "Server response is missing required fields."

if has '"ipAccepted":'; then
  has '"ipAccepted":true' || fail "Server did not accept the reported IP."
  { has '"summary":\{[^}]*"failed":[0-9]+' && has '"status":"'; } || fail "Server response is missing required fields."
  has '"summary":\{[^}]*"failed":0[,}]' || fail "IP was received but DNS is not up to date: $HTTP_BODY"
elif [ "$IP_MODE" = "dual" ]; then
  fail "This PulseDNS server does not support dual-stack reports. Upgrade it or set IP_MODE to ipv4 or ipv6."
fi
if has '"status":"(FAILED|PARTIAL_SUCCESS)"' || ! has '"success":true'; then
  fail "IP was received but DNS is not up to date: $HTTP_BODY"
fi

[ -z "$MISSING" ] || fail "Could not detect a public $MISSING address; only the other family was updated."
echo "[PulseDNS Agent] Success! $HTTP_BODY"
