# PulseDNS — Security Policy & Controls

This document details the security architecture, encryption standards, authentication models, and data protection mechanisms enforced throughout PulseDNS.

---

## 1. Homelab Security Model & Design Principles

PulseDNS is a **single-instance dashboard for a trusted network**, protected by one admin password. Run it on a private LAN, in a VPN (Tailscale / WireGuard) or behind a reverse proxy with HTTPS. Over plain HTTP, anyone who can read the network traffic can read the password and the session.

- **Sign-in**: Every page and API needs a session, except the sign-in page, `/api/health` and `/api/agent/update`. The password is `ADMIN_PASSWORD` (required, at least 12 characters; the server exits without it). After 10 wrong passwords, sign-in is closed for 15 minutes for everyone, because client addresses cannot be trusted without knowing the proxy. Existing sessions keep working. Wrong attempts appear in the activity log.
- **Sessions**: A signed token in a cookie with `HttpOnly`, `SameSite=Strict`, and `Secure` when the browser uses HTTPS. It is valid for 30 days. Signing out deletes it from that browser only; changing `ADMIN_PASSWORD` or `ENCRYPTION_KEY` ends all sessions.
- **Host Check (DNS rebinding)**: Every request, including `GET` and static files, must use a known host name: `localhost`, a loopback or private IP address, `*.local`, `*.home.arpa`, or a name in `TRUSTED_HOSTS`. A rebinding attack arrives under the attacker's domain and gets `403 Forbidden`. `X-Forwarded-Host` is ignored.
- **Origin Check (CSRF)**: A request that changes data must have an `Origin` equal to the host and port it was sent to, or listed in `TRUSTED_HOSTS`, and `Content-Type: application/json`. Other machines and ports on the same LAN are refused.
- **Public Addresses Only**: Private, loopback, link-local and CGNAT addresses are never written to DNS by a job, whether reported by an agent or by an IP mirror. An agent report without an address is refused.
- **IP Mirrors (SSRF)**: Mirrors on private addresses are refused, also when their name resolves to one or they redirect to one. What a mirror answered is never shown. One gap remains: the name is resolved once for the check and again for the request, so a hostile DNS server could direct a single request elsewhere. Its answer would not be shown.
- **Zero Client Token Exposure**: Plaintext provider credentials (such as Cloudflare API tokens) are never transmitted to browser clients after initial verification.
- **Encrypted Credentials at Rest**: All API tokens and provider credentials stored in SQLite are encrypted using **AES-256-GCM**.
- **Remote Agent Authentication**: Remote clients reporting IP changes are cryptographically authenticated via unique, revocable SHA-256 hashed bearer tokens. The endpoint does not use the login session.

---

## 2. Encryption at Rest (AES-256-GCM)

Provider secrets are encrypted prior to database insertion:

```
Plaintext Token + Master Key (ENCRYPTION_KEY) + 128-bit Random IV
                    │
                    ▼
           AES-256-GCM Cipher
                    │
    ┌───────────────┼───────────────┐
    ▼               ▼               ▼
Ciphertext     128-bit IV      128-bit Tag
```

- **Algorithm**: `aes-256-gcm`
- **Key Derivation**: If a 64-character hex string is supplied in `ENCRYPTION_KEY`, it is loaded directly as a 256-bit key. Otherwise, SHA-256 key derivation is enforced.
- **Unsafe Keys**: The server exits at startup when `ENCRYPTION_KEY` is missing, shorter than 32 characters, or one of the values published in the source code or documentation. To move stored secrets to a new key, see [Replace the encryption key](docs/DATABASE-UPGRADE.md#replace-the-encryption-key).
- **Tampering Detection**: The Galois Counter Mode Authentication Tag (`tag`) guarantees integrity. Any alteration to the ciphertext or IV causes decryption to abort.

---

## 3. Remote Agent Authentication & Hashing

For distributed deployments where remote home servers or routers report dynamic public IPs:
- Each agent receives a unique random bearer token prefixed with `pulse_` (`pulse_` + 64 hex characters).
- The raw token is displayed **only once** to the user upon creation.
- The server stores only the **SHA-256 hash** of the token in `RemoteAgent.tokenHash`.
- When reporting to `/api/agent/update`, incoming tokens are hashed on-the-fly and compared against the database.
- Tokens can be instantly revoked from the Remote agents page.

---

## 4. Audit Logging & Secret Masking

PulseDNS logs system events (provider connections, record modifications, DDNS triggers, agent tokens) into the `AuditLog` table.
Before any metadata object is serialized into JSON:
- Recursive sanitization scans key names for sensitive patterns (`token`, `password`, `secret`, `key`, `credentials`, `authorization`, `bearer`).
- Matching fields are replaced with `[REDACTED]`.
- Stack traces and internal error messages are sanitized before client exposure.

---

## 5. Security Headers

Every HTTP response includes hardening headers:
- `Content-Security-Policy`: scripts run only with a nonce that is new for every response. Inline styles are allowed, and images from any HTTPS host, for the Discord avatar preview. The policy is set in `src/proxy.ts`.
- `Strict-Transport-Security` (180 days, this host only), sent only when the reverse proxy sets `X-Forwarded-Proto: https`
- `X-Frame-Options: DENY` (clickjacking defense)
- `X-Content-Type-Options: nosniff` (MIME sniffing defense)
- `X-XSS-Protection: 1; mode=block`
- `Referrer-Policy: strict-origin-when-cross-origin`

---

## 6. Reporting Security Vulnerabilities

If you discover a security issue or vulnerability in PulseDNS, please submit a report through GitHub Security Advisories or contact the repository maintainers directly.
