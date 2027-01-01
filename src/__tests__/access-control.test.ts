import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { PATCH as patchSettings } from '@/app/api/settings/route';
import prisma from '@/lib/prisma';
import { isTrustedHost } from '@/lib/security';
import { createSession, isValidSession, SESSION_COOKIE } from '@/lib/session';
import { proxy } from '@/proxy';
import { jsonRequest } from '../../test-support/app';

const LAN = '192.168.1.50:3000';
const PASSWORD = process.env.ADMIN_PASSWORD as string;

/** Send a request through the proxy. Resolves to the status; 200 means it reached the page or route. */
async function send(method: string, path: string, headers: Record<string, string> = {}, signedIn = true) {
  const all: Record<string, string> = { host: LAN, ...headers };
  if (signedIn) all.cookie = `${SESSION_COOKIE}=${await createSession()}`;
  return proxy(new NextRequest(`http://localhost:3000${path}`, { method, headers: all }));
}
const status = async (...args: Parameters<typeof send>) => (await send(...args)).status;
const json = { 'content-type': 'application/json' };

beforeEach(() => {
  vi.stubEnv('TRUSTED_HOSTS', '');
  vi.stubEnv('TRUSTED_ORIGINS', '');
  (globalThis as any).loginFailures = undefined;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('response headers', () => {
  it('scripts need a nonce that is new for every response, and Next.js receives the same one', async () => {
    const csps = [];
    for (const path of ['/', '/login']) {
      const { headers } = await send('GET', path);
      const csp = headers.get('content-security-policy') as string;
      expect(csp).toMatch(/script-src 'self' 'nonce-[\w+/=]{20,}' 'strict-dynamic';/);
      expect(csp).not.toMatch(/script-src[^;]*unsafe/);
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain('upgrade-insecure-requests'); // would break plain HTTP on a LAN
      expect(headers.get('x-middleware-request-content-security-policy')).toBe(csp);
      csps.push(csp);
    }
    expect(csps[0]).not.toBe(csps[1]);
  });

  it('HSTS is sent only behind HTTPS', async () => {
    expect((await send('GET', '/')).headers.get('strict-transport-security')).toBeNull();
    expect((await send('GET', '/', { 'x-forwarded-proto': 'http' })).headers.get('strict-transport-security')).toBeNull();
    expect((await send('GET', '/', { 'x-forwarded-proto': 'https' })).headers.get('strict-transport-security')).toContain('max-age=');
  });
});

describe('the host is checked on every request', () => {
  it.each([
    ['GET', '/'],
    ['GET', '/login'],
    ['GET', '/api/records'],
    ['GET', '/api/health'],
    ['GET', '/_next/static/chunks/main.js'],
    ['POST', '/api/jobs'],
    ['POST', '/api/auth/login'],
    ['POST', '/api/agent/update'],
  ])('%s %s is refused under a foreign name', async (method, path) => {
    const host = 'evil.attacker.com';
    expect(await status(method, path, { ...json, host, origin: `http://${host}` })).toBe(403);
    // A header any client can set does not help
    expect(await status(method, path, { ...json, host, 'x-forwarded-host': LAN, origin: `http://${LAN}` })).toBe(403);
  });

  it.each([
    'localhost:3000', '127.0.0.1', '[::1]:3000', '[fd00::5]:3000', '10.1.2.3:8080', '100.85.12.34', 'nas.local', 'dns.home.arpa:3000',
  ])('%s is allowed without configuration', (host) => expect(isTrustedHost(host)).toBe(true));

  it.each([
    '', 'evil.com', 'localhost.evil.com', '192.168.1.1.evil.com', 'evil.com:3000@localhost', 'localhost/evil.com', 'evil-home.arpa', 'notlocal', '8.8.8.8',
  ])('"%s" is not', (host) => expect(isTrustedHost(host)).toBe(false));

  it.each(['TRUSTED_HOSTS', 'TRUSTED_ORIGINS'])('%s adds names, written as a host or as an origin', async (name) => {
    vi.stubEnv(name, ' ddns.example.com, https://dash.example.net ,');
    expect(await status('GET', '/', { host: 'DDNS.example.com:3000' })).toBe(200);
    expect(await status('GET', '/', { host: 'dash.example.net' })).toBe(200);
    expect(await status('GET', '/', { host: 'sub.ddns.example.com' })).toBe(403);
  });
});

describe('requests that change data', () => {
  it('are accepted from the dashboard itself', async () => {
    expect(await status('POST', '/api/jobs', { ...json, origin: `http://${LAN}` })).toBe(200);
    expect(await status('DELETE', '/api/jobs/1', { 'content-type': 'application/json; charset=utf-8', origin: `http://${LAN}` })).toBe(200);
  });

  it.each([
    ['another machine on the LAN', { ...json, origin: 'http://192.168.1.99:8080' }],
    ['another port of the same machine', { ...json, origin: 'http://192.168.1.50:8080' }],
    ['another website', { ...json, origin: 'https://evil.example' }],
    ['a sandboxed page', { ...json, origin: 'null' }],
    ['a request without an origin', json],
  ])('are refused from %s', async (_label, headers) => {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) expect(await status(method, '/api/jobs', headers)).toBe(403);
  });

  it('must be JSON', async () => {
    const origin = `http://${LAN}`;
    expect(await status('POST', '/api/jobs', { origin, 'content-type': 'text/plain' })).toBe(415);
    expect(await status('POST', '/api/jobs', { origin })).toBe(415);
    expect(await status('POST', '/api/jobs', { origin: 'http://192.168.1.99:8080', 'content-type': 'text/plain' })).toBe(403);
  });

  it('work behind a proxy that ends HTTPS, with and without the default port', async () => {
    vi.stubEnv('TRUSTED_HOSTS', 'ddns.example.com');
    for (const host of ['ddns.example.com', 'ddns.example.com:443']) {
      expect(await status('POST', '/api/jobs', { ...json, host, origin: 'https://ddns.example.com' })).toBe(200);
    }
  });

  it('accept a configured origin when the proxy replaces the host', async () => {
    const headers = { ...json, host: 'localhost:3000', origin: 'https://ddns.example.com' };
    expect(await status('POST', '/api/jobs', headers)).toBe(403);
    vi.stubEnv('TRUSTED_HOSTS', 'https://ddns.example.com');
    expect(await status('POST', '/api/jobs', headers)).toBe(200);
    expect(await status('POST', '/api/jobs', { ...headers, origin: 'http://ddns.example.com' })).toBe(403);
  });
});

describe('signing in', () => {
  it('is needed for data and pages, but not for agents and the health check', async () => {
    expect(await status('GET', '/api/records', {}, false)).toBe(401);
    expect(await status('POST', '/api/jobs', { ...json, origin: `http://${LAN}` }, false)).toBe(401);
    const page = await send('GET', '/jobs?job=1', {}, false);
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toMatch(/\/login\?next=%2Fjobs%3Fjob%3D1$/);

    expect(await status('GET', '/login', {}, false)).toBe(200);
    expect(await status('GET', '/api/health', {}, false)).toBe(200);
    expect(await status('POST', '/api/agent/update', {}, false)).toBe(200);
    for (const path of ['/api/agent/tokens', '/api/agent/update/x', '/api/healthz', '/login/x']) {
      expect(await status('GET', path, {}, false)).not.toBe(200);
    }
  });

  const signIn = (password: unknown, origin = `http://${LAN}`) => login(jsonRequest('POST', '/api/auth/login', { password }, { origin }));

  it('sets a session cookie that scripts and other sites cannot use', async () => {
    const res = await signIn(PASSWORD);
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=strict/i);
    expect(cookie).not.toMatch(/Secure/i); // plain HTTP on a LAN must work
    expect(await isValidSession(res.cookies.get(SESSION_COOKIE)?.value)).toBe(true);
    expect((await signIn(PASSWORD, 'https://ddns.example.com')).headers.get('set-cookie')).toMatch(/Secure/i);
  });

  it('refuses a wrong password, records it, and never logs what was typed', async () => {
    const res = await signIn('wrong password!');
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toBeNull();
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { action: 'LOGIN_FAILED' } });
    expect(JSON.stringify(entry)).not.toContain('wrong password!');
    for (const body of [undefined, 42, null]) expect((await signIn(body)).status).toBe(400);
  });

  it('stops after ten wrong passwords, also when they arrive together, and recovers', async () => {
    const all = await Promise.all(Array.from({ length: 15 }, () => signIn('wrong')));
    expect(all.filter((r) => r.status === 401)).toHaveLength(10);
    const blocked = await signIn(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);

    vi.useFakeTimers({ now: Date.now() + 16 * 60 * 1000, toFake: ['Date'] });
    expect((await signIn(PASSWORD)).status).toBe(200);
  });

  it('ends with a new password, a new encryption key, and after 30 days', async () => {
    const token = await createSession();
    expect(await isValidSession(token)).toBe(true);
    expect(await isValidSession(`${token}x`)).toBe(false);
    expect(await isValidSession(undefined)).toBe(false);
    vi.stubEnv('ADMIN_PASSWORD', 'another long password');
    expect(await isValidSession(token)).toBe(false);
    vi.stubEnv('ADMIN_PASSWORD', PASSWORD);
    vi.stubEnv('ENCRYPTION_KEY', 'k'.repeat(40));
    expect(await isValidSession(token)).toBe(false);
    vi.stubEnv('ENCRYPTION_KEY', '0123456789abcdef'.repeat(4));
    vi.useFakeTimers({ now: Date.now() + 31 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
    expect(await isValidSession(token)).toBe(false);
  });

  it('refuses everything when the password is not configured', async () => {
    const cookie = `${SESSION_COOKIE}=${await createSession()}`;
    vi.stubEnv('ADMIN_PASSWORD', '');
    expect((await proxy(new NextRequest('http://localhost:3000/api/records', { headers: { host: LAN, cookie } }))).status).toBe(401);
  });

  it('signing out removes the cookie', async () => {
    expect((await logout()).headers.get('set-cookie')).toMatch(/pulsedns_session=;.*1970/);
  });
});

it.each(['http://127.0.0.1/', 'http://localhost:9000/ip', 'https://ok.example,http://192.168.1.1/', 'http://[::1]/'])(
  'the mirror %s cannot be saved',
  async (ipv4SourceUrls) => {
    expect((await patchSettings(jsonRequest('PATCH', '/api/settings', { ipv4SourceUrls }))).status).toBe(400);
  }
);
