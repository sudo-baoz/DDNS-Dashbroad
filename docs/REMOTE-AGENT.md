# Remote Agent

An agent runs on a machine whose public IP should appear in DNS and reports that IP to PulseDNS. Two clients are included: `scripts/pulsedns-agent.sh` (Bash and curl) and `scripts/pulsedns-agent.py` (Python 3, no packages). They behave the same.

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `AGENT_TOKEN` | required | Token from the Remote agents page → Add agent |
| `PULSEDNS_URL` | `http://localhost:3000` | PulseDNS address |
| `IP_MODE` | `ipv4` | `ipv4`, `ipv6` or `dual` |
| `CHECK_IPV6` | `false` | Older setting. `true` means `IP_MODE=ipv6` when `IP_MODE` is not set |
| `PULSEDNS_TIMEOUT` | `30` | Seconds to wait for PulseDNS, which updates DNS before it answers |
| `IPV4_SERVICES`, `IPV6_SERVICES` | public mirrors | Comma-separated URLs that return the caller's IP as plain text |

Dual-stack example:

```bash
IP_MODE=dual AGENT_TOKEN="pulse_..." PULSEDNS_URL="https://ddns.example.com" ./scripts/pulsedns-agent.sh
```

## Status in the dashboard

The Remote agents page shows the last address of each family and whether the agent still reports. PulseDNS expects a report at least as often as the agent's fastest active job runs. An agent is offline after missing three of those, and never sooner than 15 minutes. The Overview warns when an active job relies on an offline agent.

The token is shown once, when the agent is created. If it is lost, revoke the agent and add a new one.

## Exit codes

| Code | When |
|---|---|
| 0 | The IP was accepted and every job succeeded or needed no change, or the agent has no enabled jobs for that IP family |
| 1 | Any job failed, HTTP status was not 200, the response was invalid, the request timed out or failed, or a requested IP could not be detected |

The reason is printed to stderr. If only one address is found in `dual` mode, that one is still reported and the exit code is 1. When no mirror answers, nothing is sent. Reports of private, loopback, link-local or CGNAT addresses are refused with HTTP 400.

## API

`POST /api/agent/update` with `Authorization: Bearer <token>`:

```json
{ "ipv4": "192.0.2.10", "ipv6": "2001:db8::10" }
```

Send either field or both. A family that is not sent keeps its stored address, and only jobs of the reported families run. The older form `{ "ip": "192.0.2.10" }` accepts either family. A missing, invalid or non-public address rejects the whole request with HTTP 400 and stores nothing.

```json
{
  "success": false,
  "ipAccepted": true,
  "status": "PARTIAL_SUCCESS",
  "message": "IP 192.0.2.10 and 2001:db8::10 recorded from agent \"home\".",
  "reportedIp": "192.0.2.10",
  "reported": { "ipv4": "192.0.2.10", "ipv6": "2001:db8::10" },
  "summary": { "total": 3, "succeeded": 1, "failed": 1, "unchanged": 1 },
  "jobsExecuted": []
}
```

HTTP 200 means the IP was accepted. Whether DNS is up to date is in `success` and `status`:

| `status` | `success` | Meaning |
|---|---|---|
| `SUCCESS` | true | At least one record updated, none failed |
| `NO_CHANGE` | true | Every record already had the right address |
| `NO_JOBS` | true | No enabled job for the reported families |
| `PARTIAL_SUCCESS` | false | Some jobs failed |
| `FAILED` | false | Every job failed |

Errors return HTTP 400 (invalid input), 401 (unknown token) or 500, with `success: false`, `ipAccepted: false` and `error`.

## Compatibility

- **Older agents, new server**: they keep working, except that a report without an address, sent when no mirror answered, is now refused. They ignore `success`, so replace them to get useful exit codes.
- **New agents, older server**: `ipv4` and `ipv6` modes work. `dual` mode exits with an error, because older servers ignore the new fields.

## Troubleshooting

- **HTTP 403, "host ... is not allowed"**: add the host name from `PULSEDNS_URL` to `TRUSTED_HOSTS` on the PulseDNS server. Agents do not need the admin password.
- **AAAA job shows "Waiting for remote agent"**: the agent has not reported IPv6. Use `IP_MODE=dual` or `ipv6` and check that the host has IPv6 connectivity.
- **"IP was received but DNS is not up to date"**: the agent works, but the provider update failed. The message and the job's execution history give the reason.
