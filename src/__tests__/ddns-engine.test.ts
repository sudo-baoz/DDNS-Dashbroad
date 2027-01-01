import { describe, expect, it, vi } from 'vitest';
import { POST as runJobRoute } from '@/app/api/jobs/[id]/run/route';
import { executeDDNSJob, runDueDDNSJobs } from '@/lib/ddns-engine';
import prisma from '@/lib/prisma';
import {
  createAgent,
  createJob,
  createRecord,
  deliveries,
  enableNotifications,
  jsonRequest,
  providerCalls,
  settleNotifications,
  stub,
  setupApp,
} from '../../test-support/app';

setupApp();

const CURRENT = '192.0.2.10'; // what the stubbed IP mirrors report
const past = () => new Date(Date.now() - 1000);
const getRecord = (id = 'a') => prisma.dnsRecord.findUniqueOrThrow({ where: { id } });
const getJob = (id: string) => prisma.ddnsJob.findUniqueOrThrow({ where: { id } });

describe('DDNS engine: change detection and history (BUG-03)', () => {
  it('DNS-01/12: an unchanged IP makes no provider call and no history', async () => {
    await createRecord('a', { content: CURRENT });
    const job = await createJob('a');
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });
    expect(providerCalls()).toHaveLength(0);
    expect(await prisma.ipHistory.count()).toBe(0);
  });

  it('DNS-02/13: a changed IP is written once, with one history row and one notification', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS', previousIp: '192.0.2.1' });
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });

    expect(stub.records['cf-a'].content).toBe(CURRENT);
    expect(await prisma.ipHistory.findMany()).toMatchObject([{ oldIp: '192.0.2.1', newIp: CURRENT }]);
    expect(await deliveries('PUBLIC_IP_CHANGED')).toHaveLength(1);
  });

  it('DNS-03: a forced update with the same IP calls the provider but records no IP change', async () => {
    await enableNotifications();
    await createRecord('a', { content: CURRENT });
    const job = await createJob('a');
    const res = await runJobRoute(jsonRequest('POST', `/api/jobs/${job.id}/run`), { params: Promise.resolve({ id: job.id }) });

    expect(await res.json()).toMatchObject({ status: 'SUCCESS', message: expect.stringContaining('unchanged') });
    expect(providerCalls('PATCH')).toHaveLength(1);
    expect(await prisma.ddnsExecution.count({ where: { status: 'SUCCESS' } })).toBe(1);
    expect(await prisma.ipHistory.count()).toBe(0);
    expect(await deliveries('PUBLIC_IP_CHANGED')).toHaveLength(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'DNS_UPDATE' } });
    expect(audit.description).toContain('IP unchanged');
  });

  it('DNS-04: a forced update with a new IP records exactly one change', async () => {
    await createRecord('a');
    const job = await createJob('a');
    await executeDDNSJob(job.id, { force: true });
    await executeDDNSJob(job.id, { force: true });
    expect(await prisma.ipHistory.count()).toBe(1);
  });

  it('DNS-05/13: failing updates record no success, and the change is announced once it lands', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    stub.cloudflare = { status: 403, code: 10000, message: 'Authentication error' };
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED' });
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED' });
    expect(await prisma.ipHistory.count()).toBe(0);
    expect((await getRecord()).content).toBe('192.0.2.1');
    expect(await deliveries('PUBLIC_IP_CHANGED')).toHaveLength(0);

    stub.cloudflare = null;
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS' });
    expect(await prisma.ipHistory.count()).toBe(1);
    expect(await deliveries('PUBLIC_IP_CHANGED')).toHaveLength(1);
  });

  it('DNS-06: a provider that never answers times out and releases the lock', async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(100));
    await createRecord('a');
    const job = await createJob('a');
    stub.cloudflare = 'hang';
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED', message: expect.stringContaining('timeout') });
    stub.cloudflare = null;
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS' });
  });

  it('DNS-07: rate limiting fails the run, schedules a retry and is not reported as an outage', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a', { intervalSeconds: 3600 });
    stub.cloudflare = { status: 429, code: 10429, message: 'Rate limit exceeded' };
    await executeDDNSJob(job.id);
    const after = await getJob(job.id);
    expect(after.status).toBe('FAILED');
    expect(after.nextExecutionAt!.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    expect(await deliveries('PROVIDER_CONNECTION_LOST')).toHaveLength(0);
  });

  it('DNS-09: concurrent executions of one job write to the provider once', async () => {
    await createRecord('a');
    const job = await createJob('a');
    const results = await Promise.all([executeDDNSJob(job.id), executeDDNSJob(job.id)]);
    expect(results.map((r) => r.status)).toEqual(['SUCCESS', 'NO_CHANGE']);
    expect(providerCalls('PATCH')).toHaveLength(1);
    expect(await prisma.ipHistory.count()).toBe(1);
  });

  it('DNS-09: the lock is shared with a separately loaded copy of the engine, as in the Next.js bundles', async () => {
    await createRecord('a');
    const job = await createJob('a');
    vi.resetModules();
    const other = await import('@/lib/ddns-engine');
    expect(other.executeDDNSJob).not.toBe(executeDDNSJob);
    await Promise.all([executeDDNSJob(job.id), other.executeDDNSJob(job.id)]);
    expect(providerCalls('PATCH')).toHaveLength(1);
  });

  it('DNS-10: independent jobs run concurrently', async () => {
    const ids = ['a', 'b', 'c'];
    for (const id of ids) await createRecord(id);
    const jobs = await Promise.all(ids.map((id) => createJob(id)));
    const results = await Promise.all(jobs.map((j) => executeDDNSJob(j.id)));
    expect(results.every((r) => r.status === 'SUCCESS')).toBe(true);
  });

  it('overlapping scheduler passes do not run the same jobs twice', async () => {
    await createRecord('a');
    await createJob('a');
    const passes = await Promise.all([runDueDDNSJobs(), runDueDDNSJobs()]);
    expect(passes.flat()).toHaveLength(1);
  });

  it('DNS-11: equivalent IPv6 spellings count as the same address', async () => {
    stub.ipv6 = '2001:db8::10';
    await createRecord('v6', { type: 'AAAA', content: '2001:0DB8:0000:0000:0000:0000:0000:0010' });
    const job = await createJob('v6', { ipVersion: 'IPv6' });
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });
    await executeDDNSJob(job.id, { force: true });
    expect(await prisma.ipHistory.count()).toBe(0);
  });

  it('refuses legacy jobs that pair a record with the wrong IP family', async () => {
    await createRecord('a');
    const job = await createJob('a', { ipVersion: 'IPv6' });
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED', message: expect.stringContaining('misconfigured') });
    expect(providerCalls()).toHaveLength(0);
  });
});

describe('DDNS engine: provider outage state', () => {
  it('DNS-14: an outage is reported once and followed by one recovery', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    stub.cloudflare = { status: 503, code: 503, message: 'HTTP 503 network failure' };
    await executeDDNSJob(job.id);
    await settleNotifications();
    await executeDDNSJob(job.id);
    expect(await deliveries('PROVIDER_CONNECTION_LOST')).toHaveLength(1);

    stub.cloudflare = null;
    await executeDDNSJob(job.id);
    await settleNotifications();
    await executeDDNSJob(job.id, { force: true });
    expect(await deliveries('PROVIDER_CONNECTION_RECOVERED')).toHaveLength(1);
  });

  it('DNS-15: a healthy provider never reports a recovery', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    await executeDDNSJob(job.id);
    await executeDDNSJob(job.id, { force: true });
    expect(await deliveries('PROVIDER_CONNECTION_RECOVERED')).toHaveLength(0);
  });

  it('a failing IP mirror is not reported as a provider outage', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    stub.ipv4 = null; // mirrors answer 503
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED' });
    expect(await deliveries('PROVIDER_CONNECTION_LOST')).toHaveLength(0);
  });
});

describe('DDNS engine: reconciliation with the provider (BUG-07)', () => {
  it('DNS-16/20: when due and in sync it reads once, writes nothing and reschedules', async () => {
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    const job = await createJob('a');
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });
    expect(providerCalls('GET')).toHaveLength(1);
    expect(providerCalls('PATCH')).toHaveLength(0);

    const minutes = ((await getRecord()).nextReconcileAt!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
  });

  it('DNS-17/22: drift is repaired once, audited, and is not an IP change', async () => {
    await enableNotifications();
    await createRecord('a', { content: CURRENT, nextReconcileAt: null });
    const job = await createJob('a');
    stub.records['cf-a'].content = '192.0.2.99';

    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS', previousIp: '192.0.2.99' });
    expect(stub.records['cf-a'].content).toBe(CURRENT);
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });

    expect(providerCalls('PATCH')).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: 'DNS_DRIFT' } })).toBe(1);
    expect(await prisma.ipHistory.count()).toBe(0);
    expect(await deliveries('PUBLIC_IP_CHANGED')).toHaveLength(0);
  });

  it('DNS-18: repairing a proxied record sends only the address and keeps external TTL and proxy changes', async () => {
    await createRecord('a', { content: CURRENT, nextReconcileAt: past(), proxied: false, ttl: 1 });
    const job = await createJob('a');
    Object.assign(stub.records['cf-a'], { content: '192.0.2.99', proxied: true, ttl: 300 });

    await executeDDNSJob(job.id);
    expect(providerCalls('PATCH')).toMatchObject([
      { path: '/zones/zone-1/dns_records/cf-a', body: { content: CURRENT } },
    ]);
    expect(Object.keys(providerCalls('PATCH')[0].body)).toEqual(['content']);
    expect(await getRecord()).toMatchObject({ proxied: true, ttl: 300, content: CURRENT });
  });

  it('DNS-19: nothing is read before reconciliation is due', async () => {
    await createRecord('a', { content: CURRENT });
    const job = await createJob('a');
    stub.records['cf-a'].content = '192.0.2.99';
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'NO_CHANGE' });
    expect(providerCalls()).toHaveLength(0);
  });

  it('DNS-21: disabled jobs and unmanaged records are left alone', async () => {
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    await createRecord('b', { content: CURRENT, nextReconcileAt: past(), isManaged: false });
    await createJob('a', { enabled: false });
    await createJob('b');
    stub.records['cf-a'].content = '192.0.2.99';
    stub.records['cf-b'].content = '192.0.2.99';
    await runDueDDNSJobs();
    expect(providerCalls()).toHaveLength(0);
  });

  it('DNS-08: a record deleted at the provider is reported once and never recreated', async () => {
    await enableNotifications();
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    const job = await createJob('a');
    delete stub.records['cf-a'];

    for (let i = 0; i < 3; i++) {
      expect(await executeDDNSJob(job.id)).toMatchObject({
        status: 'FAILED',
        message: expect.stringContaining('no longer exists'),
      });
    }
    expect(await getJob(job.id)).toMatchObject({ status: 'FAILED' });
    expect(providerCalls()).toHaveLength(1);
    expect(stub.records).toEqual({});
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(1);
  });

  it('a provider outage during reconciliation keeps local data, backs off and sends one alert', async () => {
    await enableNotifications();
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    const job = await createJob('a');
    stub.cloudflare = { status: 503, code: 503, message: 'HTTP 503 network failure' };

    expect(await executeDDNSJob(job.id)).toMatchObject({
      status: 'NO_CHANGE',
      message: expect.stringContaining('Could not verify'),
    });
    await executeDDNSJob(job.id);
    expect(providerCalls()).toHaveLength(1);
    const record = await getRecord();
    expect(record).toMatchObject({ content: CURRENT, reconcileError: null });
    expect(record.nextReconcileAt!.getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    expect(await deliveries('PROVIDER_CONNECTION_LOST')).toHaveLength(1);
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(0);
  });

  it('DNS-22: a repair that fails is retried without repeating the drift report', async () => {
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    const job = await createJob('a');
    stub.records['cf-a'].content = '192.0.2.99';
    stub.cloudflare = { status: 500, code: 1, message: 'boom' };
    stub.failOnly = 'PATCH';
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED' });
    expect((await getRecord()).content).toBe('192.0.2.99'); // mirrors what the provider really serves

    stub.cloudflare = null;
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS' });
    expect(await prisma.auditLog.count({ where: { action: 'DNS_DRIFT' } })).toBe(1);
    expect(await prisma.ipHistory.count()).toBe(0);
    expect(providerCalls('GET')).toHaveLength(1);
  });

  it('works for agent jobs, using the reported address of the job family', async () => {
    await createAgent({ lastReportedIPv4: CURRENT });
    await createRecord('a', { content: CURRENT, nextReconcileAt: past() });
    const job = await createJob('a', { sourceMode: 'REMOTE_AGENT', remoteAgentId: 'agent-1' });
    stub.records['cf-a'].content = '192.0.2.99';
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'SUCCESS' });
  });
});
