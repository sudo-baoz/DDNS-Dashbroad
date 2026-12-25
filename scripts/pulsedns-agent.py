#!/usr/bin/env python3
"""
PulseDNS Reference Agent - Lightweight Python 3 Client
Zero third-party dependencies (uses standard library urllib).
Reports current public IP to your self-hosted PulseDNS Dashboard.

Exit code 0: the report was accepted and no DNS job failed (including "no jobs bound").
Exit code 1: anything else, so cron/systemd can alert. See docs/REMOTE-AGENT.md.
"""
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.request

PULSEDNS_URL = os.environ.get("PULSEDNS_URL", "http://localhost:3000").rstrip("/")
AGENT_TOKEN = os.environ.get("AGENT_TOKEN", "")
CHECK_IPV6 = os.environ.get("CHECK_IPV6", "false").lower() in ("true", "1", "yes")
IP_MODE = os.environ.get("IP_MODE", "ipv6" if CHECK_IPV6 else "ipv4").lower()

IPV4_SERVICES = os.environ.get(
    "IPV4_SERVICES", "https://api.ipify.org,https://icanhazip.com,https://ifconfig.me/ip"
).split(",")
IPV6_SERVICES = os.environ.get(
    "IPV6_SERVICES", "https://api6.ipify.org,https://ipv6.icanhazip.com"
).split(",")

OK_STATUSES = ("SUCCESS", "NO_CHANGE", "NO_JOBS")


def fail(message):
    print(f"[PulseDNS Agent] ERROR: {message}", file=sys.stderr)
    sys.exit(1)


def detect_ip(services, version):
    """Return the first valid address of the wanted family, or None."""
    for url in services:
        try:
            req = urllib.request.Request(url.strip(), headers={"User-Agent": "PulseDNS-Agent/1.1"})
            with urllib.request.urlopen(req, timeout=5) as res:
                ip = ipaddress.ip_address(res.read(200).decode("utf-8").strip())
            if ip.version == version:
                return str(ip)
        except Exception:
            continue
    return None


def check_response(body, dual):
    """Return an error message unless the response proves that no DNS job failed."""
    try:
        data = json.loads(body)
    except ValueError:
        return "Server returned invalid JSON."
    if not isinstance(data, dict) or not isinstance(data.get("jobsExecuted"), list):
        return "Server response is missing required fields."

    jobs = data["jobsExecuted"]
    failed = [j for j in jobs if not isinstance(j, dict) or j.get("status") == "FAILED"]

    if "ipAccepted" in data:
        summary = data.get("summary")
        if not isinstance(summary, dict) or not isinstance(summary.get("failed"), int):
            return "Server response is missing required fields."
        if data["ipAccepted"] is not True:
            return "Server did not accept the reported IP."
        if data.get("status") not in OK_STATUSES or summary["failed"] > 0:
            failed = failed or [None]
    elif dual:
        return "This PulseDNS server does not support dual-stack reports. Upgrade it or set IP_MODE to ipv4 or ipv6."

    if failed or data.get("success") is not True:
        details = "; ".join(str(j.get("message")) for j in failed if isinstance(j, dict))
        return f"IP was received but DNS is not up to date (status {data.get('status', 'FAILED')}). {details}".strip()
    return None


def main():
    if not AGENT_TOKEN:
        print("Error: AGENT_TOKEN environment variable is required.", file=sys.stderr)
        print("Usage: AGENT_TOKEN='pulse_xxx' PULSEDNS_URL='https://ddns.example.com' python3 pulsedns-agent.py", file=sys.stderr)
        sys.exit(1)
    if IP_MODE not in ("ipv4", "ipv6", "dual"):
        fail(f"IP_MODE must be ipv4, ipv6 or dual, not '{IP_MODE}'.")
    try:
        timeout = float(os.environ.get("PULSEDNS_TIMEOUT", "30"))
        if timeout <= 0:
            raise ValueError
    except ValueError:
        fail("PULSEDNS_TIMEOUT must be a positive number of seconds.")

    print(f"[PulseDNS Agent] Detecting public IP (mode: {IP_MODE})...")
    ipv4 = detect_ip(IPV4_SERVICES, 4) if IP_MODE != "ipv6" else None
    ipv6 = detect_ip(IPV6_SERVICES, 6) if IP_MODE != "ipv4" else None

    if IP_MODE == "dual":
        payload = {k: v for k, v in (("ipv4", ipv4), ("ipv6", ipv6)) if v}
        missing = [name for name, v in (("IPv4", ipv4), ("IPv6", ipv6)) if not v]
        if not payload:
            fail("Could not detect a public IPv4 or IPv6 address. Nothing was reported.")
    else:
        # "ip" is understood by every server version
        ip = ipv4 or ipv6
        missing = []
        if not ip and IP_MODE == "ipv6":
            fail("Could not detect a public IPv6 address. Nothing was reported.")
        payload = {"ip": ip} if ip else {}

    if payload:
        print(f"[PulseDNS Agent] Detected IP: {', '.join(payload.values())}")
    else:
        print("[PulseDNS Agent] Could not reach public IP mirrors. Falling back to server-side socket detection.")

    req = urllib.request.Request(
        f"{PULSEDNS_URL}/api/agent/update",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {AGENT_TOKEN}",
            "Content-Type": "application/json",
            "User-Agent": "PulseDNS-Agent/1.1",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            status, body = res.status, res.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        fail(f"Server returned HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:500]}")
    except Exception as e:
        fail(f"Request failed: {e}")

    if status != 200:
        fail(f"Server returned unexpected HTTP {status}.")
    error = check_response(body, IP_MODE == "dual")
    if error:
        fail(error)
    if missing:
        fail(f"Could not detect a public {missing[0]} address; only the other family was updated.")
    print(f"[PulseDNS Agent] Success! Server response: {body}")


if __name__ == "__main__":
    main()
