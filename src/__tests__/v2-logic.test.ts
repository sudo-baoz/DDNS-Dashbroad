import { createSession, SESSION_COOKIE } from '@/lib/session';
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { agentStatus } from '@/lib/agent-status';
import { resolveWindow } from '@/lib/analytics';
import { addressError, countdown, eventHref, formatRate, timeAgo, toCsv } from '@/lib/format';
import { evaluateHealth, HealthInput } from '@/lib/health';
import { MASK, maskText } from '@/lib/privacy';
import { middleware } from '@/middleware';

const NOW = Date.parse('2026-12-25T10:24:30Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000);

describe('agent status', () => {
  it.each([
    ['never reported', null, [], 'UNKNOWN'],
    ['no jobs, inside 15 minutes', ago(15), [], 'ONLINE'],
    ['no jobs, after 15 minutes', ago(15.1), [], 'OFFLINE'],
    ['fast job, never sooner than 15 minutes', ago(14), [60], 'ONLINE'],
    ['slow job, three intervals', ago(89), [1800], 'ONLINE'],
    ['slow job, more than three intervals', ago(91), [1800], 'OFFLINE'],
    ['the fastest job decides', ago(31), [3600, 600], 'OFFLINE'],
  ])('%s', (_name, seen, intervals, expected) => {
    expect(agentStatus(seen, intervals, NOW)).toBe(expected);
  });
});

describe('health', () => {
  const job = (id: string, over = {}) => ({
    id, name: id, enabled: true, status: 'SUCCESS', lastError: null, lastExecutionAt: ago(1),
    recordId: `r-${id}`, recordName: `${id}.example.com`, remoteAgentId: null, ...over,
  });
  const base: HealthInput = {
    now: NOW,
    heartbeat: new Date(NOW - 5000),
    providers: [{ id: 'p', name: 'Home lab', status: 'CONNECTED', statusMessage: null, lastVerifiedAt: ago(1), isDown: false }],
    jobs: [job('a'), job('b'), job('c')],
    agents: [],
    missingRecords: [],
    undelivered: { count: 0, lastAt: null },
  };
  const failed = { status: 'FAILED', lastError: 'boom' };
  const offlineAgent = { id: 'x', name: 'x', status: 'OFFLINE' as const, lastSeenAt: ago(60) };

  it.each<[string, Partial<HealthInput>, string, string[]]>([
    ['all well', {}, 'OPERATIONAL', []],
    ['no provider', { providers: [] }, 'SETUP_REQUIRED', []],
    ['no jobs', { jobs: [] }, 'SETUP_REQUIRED', []],
    ['no heartbeat yet', { heartbeat: null }, 'UNKNOWN', []],
    ['old heartbeat', { heartbeat: ago(1) }, 'OFFLINE', ['worker']],
    ['every job paused', { jobs: [job('a', { enabled: false, ...failed })] }, 'UNKNOWN', []],
    ['no job has run', { jobs: [job('a', { lastExecutionAt: null })] }, 'UNKNOWN', []],
    ['provider down', { providers: [{ ...base.providers[0], isDown: true }] }, 'PARTIAL_OUTAGE', ['provider:p']],
    ['one job of three fails', { jobs: [job('a', failed), job('b'), job('c')] }, 'DEGRADED', ['job:a']],
    ['half of the jobs fail', { jobs: [job('a', failed), job('b')] }, 'PARTIAL_OUTAGE', ['job:a']],
    ['an unused agent is offline', { agents: [offlineAgent] }, 'OPERATIONAL', []],
    [
      'one cause, one issue: a job waiting for an offline agent',
      { agents: [offlineAgent], jobs: [job('a', { status: 'WAITING_FOR_IP', remoteAgentId: 'x' }), job('b')] },
      'DEGRADED',
      ['agent:x'],
    ],
    ['undelivered notifications', { undelivered: { count: 2, lastAt: ago(1) } }, 'DEGRADED', ['notifications']],
  ])('%s', (_name, over, status, issues) => {
    const health = evaluateHealth({ ...base, ...over });
    expect(health.status).toBe(status);
    expect(health.issues.map((i) => i.id)).toEqual(issues);
  });

  it('lists critical issues first', () => {
    const health = evaluateHealth({ ...base, heartbeat: ago(5), jobs: [job('a', failed)], providers: [{ ...base.providers[0], status: 'ERROR' }] });
    expect(health.issues.map((i) => i.severity)).toEqual(['critical', 'critical', 'warning']);
  });
});

describe('analytics window', () => {
  it('starts days at local midnight', () => {
    const w = resolveWindow({ range: '30d' }, NOW, 'Asia/Ho_Chi_Minh');
    expect(new Date(w.to).toISOString()).toBe('2026-12-25T17:00:00.000Z');
    expect((w.to - w.from) / w.bucketMs).toBe(30);
  });
  it.each([
    [{ from: 'yesterday' }, /valid ISO/],
    [{ from: '2026-12-02', to: '2026-12-01' }, /before its end/],
    [{ from: '2020-01-01', to: '2026-01-01' }, /366 days/],
  ])('refuses %o', (params, message) => {
    expect(() => resolveWindow(params, NOW)).toThrow(message);
  });
});

describe('privacy mode', () => {
  it.each([
    ['IP 192.0.2.10 and 2001:db8:20::1.', `IP ${MASK} and ${MASK}.`],
    ['::1 or 2001:0db8:0:0:0:0:0:1', `${MASK} or ${MASK}`],
    ['at 12:30:45 on 2026-12-25', 'at 12:30:45 on 2026-12-25'],
    ['Updated home.example.com', 'Updated home.example.com'],
  ])('%s', (text, expected) => expect(maskText(text)).toBe(expected));
  it('hides host names on request', () => {
    expect(maskText('Updated home.example.com to 192.0.2.1', true)).toBe(`Updated ${MASK} to ${MASK}`);
  });
});

describe('formatting', () => {
  it('escapes CSV and disarms formulas', () => {
    expect(toCsv([{ a: 'x,"y"', b: '=HYPERLINK("x")', c: -5, d: null }])).toBe('a,b,c,d\r\n"x,""y""","\'=HYPERLINK(""x"")",-5,');
    expect(toCsv([])).toBe('');
  });
  it('never rounds failures away', () => {
    expect([99.99, 100, null].map(formatRate)).toEqual(['99.9%', '100%', '—']);
  });
  it('counts time', () => {
    expect([timeAgo(ago(5), NOW), timeAgo(ago(0), NOW)]).toEqual(['5m ago', 'just now']);
    expect([countdown(ago(1), NOW), countdown(ago(-2), NOW), countdown(ago(-61), NOW)]).toEqual(['due', '2m 00s', '1h 01m']);
  });
  it.each([
    ['A', '192.0.2.1', true], ['A', '192.0.2.256', false], ['A', '192.0.2.01', false], ['A', '2001:db8::1', false], ['A', '', false],
    ['AAAA', '2001:db8::1', true], ['AAAA', '192.0.2.1', false], ['AAAA', '2001:db8:::1', false],
  ] as const)('%s %s valid: %s', (type, value, ok) => expect(addressError(type, value) === null).toBe(ok));
  it('links an event only to something that still exists', () => {
    expect(eventHref({ action: 'JOB_EXECUTE', metadata: '{"jobId":"a b"}' })).toBe('/jobs?job=a%20b');
    expect(eventHref({ action: 'JOB_DELETE', metadata: '{"jobId":"a"}' })).toBeNull();
    expect(eventHref({ action: 'DNS_UPDATE', metadata: 'broken' })).toBeNull();
  });
});

describe('old links', () => {
  it.each([
    ['/settings?tab=agents', '/agents'],
    ['/settings?tab=notifications', '/notifications'],
    ['/setup', '/'],
  ])('%s goes to %s', async (from, to) => {
    const headers = { host: 'localhost:3000', cookie: `${SESSION_COOKIE}=${await createSession()}` };
    const res = await middleware(new NextRequest(`http://localhost:3000${from}`, { headers }));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!, 'http://localhost:3000').pathname).toBe(to);
  });
});
