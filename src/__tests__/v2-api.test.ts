import { describe, expect, it } from 'vitest';
import { hashToken } from '@/lib/crypto';
import prisma from '@/lib/prisma';
import { getAnalytics } from '@/lib/analytics';
import { GET as activity } from '@/app/api/activity/route';
import { GET as agents } from '@/app/api/agent/tokens/route';
import { GET as agentDetails } from '@/app/api/agent/tokens/[id]/route';
import { GET as analytics } from '@/app/api/analytics/route';
import { GET as stats } from '@/app/api/dashboard/stats/route';
import { GET as jobs } from '@/app/api/jobs/route';
import { GET as jobDetails } from '@/app/api/jobs/[id]/route';
import { GET as providers } from '@/app/api/providers/route';
import { GET as records } from '@/app/api/records/route';
import { POST as refresh } from '@/app/api/records/refresh/route';
import { GET as zones, POST as sync } from '@/app/api/zones/route';
import { AGENT_TOKEN, createAgent, createJob, createRecord, jsonRequest, setupApp, stub } from '../../test-support/app';

setupApp();

const get = (path: string) => jsonRequest('GET', path);

describe('secrets never reach the browser', () => {
  it('no list or detail response holds credentials, token hashes or their encryption data', async () => {
    const { id: agentId } = await createAgent({ lastReportedIPv4: '192.0.2.7' });
    await createRecord('r');
    const job = await createJob('r', { sourceMode: 'REMOTE_AGENT', remoteAgentId: agentId });
    const { encryptedCredentials, iv, tag } = await prisma.providerIntegration.findFirstOrThrow();

    const responses = await Promise.all([
      stats(get('/api/dashboard/stats')),
      jobs(get('/api/jobs')),
      jobDetails(get(`/api/jobs/${job.id}`), { params: Promise.resolve({ id: job.id }) }),
      records(get('/api/records')),
      zones(get('/api/zones')),
      providers(get('/api/providers')),
      agents(get('/api/agent/tokens')),
      agentDetails(get(`/api/agent/tokens/${agentId}`), { params: Promise.resolve({ id: agentId }) }),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(200);
      const text = await res.text();
      for (const secret of [encryptedCredentials, iv, tag, hashToken(AGENT_TOKEN), 'cf-test-token']) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/tokenHash|encryptedCredentials/);
    }
  });
});

describe('zone sync', () => {
  it('adds new records and counts them', async () => {
    await createRecord('known');
    stub.records.fresh = { id: 'fresh', name: 'fresh.example.com', type: 'A', content: '192.0.2.9', ttl: 1 };
    expect((await sync(jsonRequest('POST', '/api/zones'))).status).toBe(200);
    expect(await prisma.dnsRecord.findFirst({ where: { name: 'fresh.example.com' } })).toMatchObject({ isManaged: false });
  });

  it('reports a provider that refused instead of claiming success', async () => {
    stub.cloudflare = { status: 403, code: 9109, message: 'Invalid access token' };
    const res = await sync(jsonRequest('POST', '/api/zones'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/^Could not sync Test: .*Invalid access token/);
    expect(await prisma.auditLog.findFirst({ where: { action: 'ZONE_SYNC' } })).toMatchObject({ severity: 'WARN' });
  });
});

describe('record refresh', () => {
  it('reports every record by itself', async () => {
    await createRecord('a');
    await createRecord('b');
    stub.records['cf-a'].content = '192.0.2.77';
    delete stub.records['cf-b'];
    const res = await refresh(jsonRequest('POST', '/api/records/refresh', { ids: ['a', 'b', 'ghost'] }));
    const { success, results } = await res.json();
    expect(success).toBe(false);
    expect(Object.fromEntries(results.map((r: any) => [r.id, r.ok]))).toEqual({ a: true, b: false, ghost: false });
    expect((await prisma.dnsRecord.findUniqueOrThrow({ where: { id: 'a' } })).content).toBe('192.0.2.77');
  });
  it.each([[{}], [{ ids: [] }], [{ ids: [1] }], ['not json']])('refuses %o', async (body) => {
    expect((await refresh(jsonRequest('POST', '/api/records/refresh', body))).status).toBe(400);
  });
});

describe('analytics', () => {
  const FROM = Date.parse('2026-12-01T00:00:00Z');
  const HOUR = 3_600_000;
  const window = { from: FROM, to: FROM + 2 * HOUR, bucketMs: HOUR };
  const run = (jobId: string, status: string, offset: number, durationMs = 100, message = status) =>
    prisma.ddnsExecution.create({ data: { jobId, status, durationMs, message, detectedIp: '192.0.2.1', executedAt: new Date(FROM + offset) } });

  it('counts runs per bucket and job, and compares with the window before', async () => {
    await createRecord('a');
    await createRecord('b', { type: 'AAAA' });
    const [a, b] = [await createJob('a'), await createJob('b', { ipVersion: 'IPv6' })];
    await run(a.id, 'SUCCESS', -HOUR); // the window before
    await run(a.id, 'NO_CHANGE', 0); // the start is inside
    await run(a.id, 'FAILED', HOUR - 1, 400, 'timeout');
    await run(b.id, 'SUCCESS', HOUR);
    await run(b.id, 'SUCCESS', 2 * HOUR); // the end is outside

    const all = await getAnalytics(window);
    expect(all.totals).toMatchObject({ total: 3, success: 1, noChange: 1, failed: 1, avgDurationMs: 200 });
    expect(all.totals.successRate).toBeCloseTo(66.67, 1);
    expect(all.buckets.map((x) => x.total)).toEqual([2, 1]);
    expect(all.previous).toMatchObject({ total: 1, success: 1 });
    expect(all.failureCauses).toEqual([{ message: 'timeout', count: 1 }]);
    expect(all.jobs.find((j) => j.id === a.id)?.cells.map((c) => c?.error ?? null)).toEqual(['timeout', null]);

    expect((await getAnalytics(window, { ipVersion: 'IPv6' })).totals.total).toBe(1);
    expect((await getAnalytics(window, { jobId: a.id })).totals.total).toBe(2);
    expect((await getAnalytics(window, { zoneId: 'other' })).totals).toMatchObject({ total: 0, successRate: null, avgDurationMs: null });
  });

  it('answers 400 to a range that cannot be used', async () => {
    expect((await analytics(get('/api/analytics?from=x'))).status).toBe(400);
    expect((await analytics(get('/api/analytics?range=7d'))).status).toBe(200);
  });
});

describe('agent details', () => {
  it('answers 404 for an unknown agent', async () => {
    expect((await agentDetails(get('/api/agent/tokens/ghost'), { params: Promise.resolve({ id: 'ghost' }) })).status).toBe(404);
  });
});

describe('activity filters', () => {
  it('selects by resource, time and what the notification center shows', async () => {
    const log = (action: string, severity: string, day: number, metadata: object = {}) =>
      prisma.auditLog.create({ data: { action, severity, description: action, metadata: JSON.stringify(metadata), createdAt: new Date(`2026-12-0${day}`) } });
    await log('JOB_CREATE', 'INFO', 1, { jobId: 'j1' });
    await log('IP_CHANGE', 'INFO', 2, { jobId: 'j2' });
    await log('PROVIDER_ERROR', 'ERROR', 3);
    const actions = async (query: string) => (await (await activity(get(`/api/activity?${query}`))).json()).logs.map((l: any) => l.action);
    expect(await actions('resourceId=j1')).toEqual(['JOB_CREATE']);
    expect(await actions('from=2026-12-02&to=2026-12-03')).toEqual(['IP_CHANGE']);
    expect(await actions('notable=true')).toEqual(['PROVIDER_ERROR', 'IP_CHANGE']);
  });
});
