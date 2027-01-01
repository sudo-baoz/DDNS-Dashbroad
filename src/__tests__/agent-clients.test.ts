import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Runs the real agent scripts against a local HTTP server and checks what cron or systemd would see. */

const TOKEN = 'pulse_secret_token';
const IPV4 = '192.0.2.10';
const IPV6 = '2001:db8::10';

type Reply = { status?: number; body: unknown } | 'hang';
const replies = new Map<string, Reply>();
const received = new Map<string, any>();
let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const [, id, ...rest] = (req.url as string).split('/');
    const route = rest.join('/');
    if (route === 'v4') return res.end(`${IPV4}\n`);
    if (route === 'v6') return res.end(`${IPV6}\n`);
    if (route === 'html') return res.end('<html>captive portal</html>');

    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', () => {
      received.set(id, { route, auth: req.headers.authorization, body: JSON.parse(text) });
      const reply = replies.get(id) as Reply;
      if (reply === 'hang') return;
      res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const python = spawnSync('python3', ['--version']).status === 0 ? 'python3' : 'python';
const clients = [
  { name: 'Python', command: python, script: 'pulsedns-agent.py' },
  { name: 'Bash', command: 'bash', script: 'pulsedns-agent.sh' },
];
let nextId = 0;

const response = (status: string, failed = 0, jobs: string[] = []) => ({
  success: failed === 0,
  ipAccepted: true,
  status,
  summary: { total: jobs.length, succeeded: 0, failed, unchanged: 0 },
  jobsExecuted: jobs.map((s, i) => ({ jobId: `j${i}`, status: s, message: `job ${i} "status":"FAILED" quoted` })),
});
const legacy = (...jobs: string[]) => ({
  success: true,
  message: 'IP recorded.',
  reportedIp: IPV4,
  jobsExecuted: jobs.map((status) => ({ status, message: 'm' })),
});

describe.each(clients)('BUG-02: $name agent', ({ command, script }) => {
  async function run(reply: Reply, env: Record<string, string> = {}) {
    const id = `case${nextId++}`;
    replies.set(id, reply);
    const child = spawn(command, [path.posix.join('scripts', script)], {
      env: {
        ...process.env,
        PULSEDNS_URL: `${base}/${id}`,
        AGENT_TOKEN: TOKEN,
        IPV4_SERVICES: `${base}/${id}/html,${base}/${id}/v4`,
        IPV6_SERVICES: `${base}/${id}/v6`,
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    const code = await new Promise((resolve) => child.on('close', resolve));
    expect(stdout + stderr).not.toContain(TOKEN);
    return { code, stdout, stderr, request: received.get(id) };
  }

  it.concurrent.each([
    ['CL-01 SUCCESS', response('SUCCESS', 0, ['SUCCESS'])],
    ['CL-04 NO_CHANGE', response('NO_CHANGE', 0, ['NO_CHANGE'])],
    ['CL-05 NO_JOBS', response('NO_JOBS')],
    ['CL-14 legacy server, all jobs fine', legacy('SUCCESS', 'NO_CHANGE')],
    ['CL-14 legacy server, no jobs', legacy()],
  ])('%s exits 0', async (_label, body) => {
    const result = await run({ body });
    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('Success!');
    expect(result.request).toEqual({
      route: 'api/agent/update',
      auth: `Bearer ${TOKEN}`,
      body: { ip: IPV4 }, // the field every server version understands
    });
  });

  it.concurrent.each<[string, Reply, string]>([
    ['CL-02 FAILED', { body: response('FAILED', 1, ['FAILED']) }, 'not up to date'],
    ['CL-03 PARTIAL_SUCCESS', { body: response('PARTIAL_SUCCESS', 1, ['SUCCESS', 'FAILED']) }, 'not up to date'],
    ['CL-06 HTTP 400', { status: 400, body: { error: 'Invalid IP' } }, 'HTTP 400'],
    ['CL-07 HTTP 401', { status: 401, body: { error: 'Invalid credentials' } }, 'HTTP 401'],
    ['CL-08 HTTP 429', { status: 429, body: { error: 'Slow down' } }, 'HTTP 429'],
    ['CL-09 HTTP 500', { status: 500, body: { error: 'Boom' } }, 'HTTP 500'],
    ['CL-10 invalid JSON', { body: '<html>proxy login</html>' }, 'invalid JSON'],
    ['CL-10 truncated JSON', { body: '{"success":true,"jobsExecuted":[' }, 'invalid JSON'],
    ['CL-10 missing fields', { body: { success: true } }, 'missing required fields'],
    ['CL-10 missing summary', { body: { ...response('SUCCESS'), summary: undefined } }, 'missing required fields'],
    ['CL-11 empty body', { body: '' }, 'invalid JSON'],
    ['CL-14 legacy server hiding a failed job', { body: legacy('SUCCESS', 'FAILED') }, 'not up to date'],
    ['report not accepted', { body: { ...response('SUCCESS'), ipAccepted: false } }, 'did not accept'],
  ])('%s exits non-zero with a reason on stderr', async (_label, reply, reason) => {
    const { code, stderr } = await run(reply);
    expect(code).toBe(1);
    expect(stderr).toContain(reason);
  });

  it.concurrent('CL-12: a server that never answers times out', async () => {
    const { code, stderr } = await run('hang', { PULSEDNS_TIMEOUT: '1' });
    expect(code).toBe(1);
    expect(stderr).toContain('Request failed');
  });

  it.concurrent('CL-13: a refused connection fails', async () => {
    const { code, stderr } = await run({ body: '' }, { PULSEDNS_URL: 'http://127.0.0.1:1' });
    expect(code).toBe(1);
    expect(stderr).toContain('Request failed');
  });

  it.concurrent('CL-15: IPv4 mode reports nothing when the mirrors fail', async () => {
    const { code, stderr, request } = await run(
      { body: response('NO_JOBS') },
      { IPV4_SERVICES: `${base}/x/html` }
    );
    expect(code).toBe(1);
    expect(stderr).toContain('IPv4');
    expect(request).toBeUndefined();
  });

  it.concurrent('CL-15: IPv6 mode reports nothing when detection fails or yields IPv4', async () => {
    const { code, stderr, request } = await run(
      { body: response('NO_JOBS') },
      { CHECK_IPV6: 'true', IPV6_SERVICES: `${base}/x/v4` }
    );
    expect(code).toBe(1);
    expect(stderr).toContain('IPv6');
    expect(request).toBeUndefined();
  });

  it.concurrent('CHECK_IPV6=true from existing configurations still reports IPv6', async () => {
    const { code, request } = await run({ body: response('SUCCESS') }, { CHECK_IPV6: 'true' });
    expect(code).toBe(0);
    expect(request.body).toEqual({ ip: IPV6 });
  });

  it.concurrent('CL-16: dual mode reports both families in one request', async () => {
    const { code, request } = await run({ body: response('SUCCESS') }, { IP_MODE: 'dual' });
    expect(code).toBe(0);
    expect(request.body).toEqual({ ipv4: IPV4, ipv6: IPV6 });
  });

  it.concurrent('CL-16: dual mode still updates the family it found, but signals the missing one', async () => {
    const { code, stderr, request } = await run(
      { body: response('SUCCESS') },
      { IP_MODE: 'dual', IPV6_SERVICES: `${base}/x/html` }
    );
    expect(code).toBe(1);
    expect(stderr).toContain('IPv6');
    expect(request.body).toEqual({ ipv4: IPV4 });
  });

  it.concurrent('CL-16: dual mode refuses to trust a legacy server, which ignores the new fields', async () => {
    const { code, stderr } = await run({ body: legacy('SUCCESS') }, { IP_MODE: 'dual' });
    expect(code).toBe(1);
    expect(stderr).toContain('dual-stack');
  });

  it.concurrent('rejects a missing token and an unknown mode', async () => {
    expect((await run({ body: '' }, { AGENT_TOKEN: '' })).code).toBe(1);
    expect((await run({ body: '' }, { IP_MODE: 'ipv5' })).code).toBe(1);
  });
});

it('the Bash agent does not put the token in the arguments of curl, which "ps" shows to every user', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsedns-curl-'));
  try {
    // Stands in for curl: notes its arguments and input, and answers like the server
    fs.writeFileSync(
      path.join(dir, 'curl'),
      `#!/usr/bin/env bash
here=$(dirname "$0")
case "$*" in
  *agent/update*) printf '%s' "$*" > "$here/args"; cat > "$here/stdin"; printf '%s\\n200' '${JSON.stringify(response('NO_JOBS'))}' ;;
  *) echo ${IPV4} ;;
esac
`,
      { mode: 0o755 }
    );
    const shell = 'export PATH="$(cd "$FAKE_CURL" && pwd):$PATH"; exec bash scripts/pulsedns-agent.sh';
    const run = spawnSync('bash', ['-c', shell], { env: { ...process.env, AGENT_TOKEN: TOKEN, FAKE_CURL: dir.replaceAll('\\', '/') }, encoding: 'utf8' });
    expect(run).toMatchObject({ status: 0, stderr: '' });
    expect(fs.readFileSync(path.join(dir, 'args'), 'utf8')).not.toContain(TOKEN);
    expect(fs.readFileSync(path.join(dir, 'stdin'), 'utf8')).toContain(`Authorization: Bearer ${TOKEN}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
