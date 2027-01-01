import { afterEach, describe, expect, it } from 'vitest';
import { PATCH as updateJob } from '@/app/api/jobs/[id]/route';
import { executeDDNSJob } from '@/lib/ddns-engine';
import { pruneOldLogs } from '@/lib/log-retention';
import { isProviderDown, notificationService } from '@/lib/notifications';
import prisma from '@/lib/prisma';
import { createJob, createRecord, deliveries, enableNotifications, jsonRequest, settleNotifications, setupApp, stub } from '../../test-support/app';

setupApp();

const lost = { type: 'PROVIDER_CONNECTION_LOST', severity: 'ERROR', title: 't', description: 'd', provider: 'cloudflare' } as const;
const recovered = { ...lost, type: 'PROVIDER_CONNECTION_RECOVERED', severity: 'SUCCESS' } as const;
const getJob = () => prisma.ddnsJob.findFirstOrThrow();

describe('provider state is recorded whatever the notification filters say', () => {
  it.each([
    ['recovery messages are off', { notifyConnectionRecovered: false }],
    ['only errors are sent', { minSeverity: 'ERROR' }],
    ['quiet hours are active', { quietHoursEnabled: true, quietHoursStart: '00:00', quietHoursEnd: '23:59' }],
  ])('a recovery is recorded when %s', async (_name, settings) => {
    await enableNotifications(settings);
    await notificationService.dispatch({ ...lost });
    expect(await isProviderDown('cloudflare')).toBe(true);
    await notificationService.dispatch({ ...recovered });
    expect(await isProviderDown('cloudflare')).toBe(false);
    expect(await deliveries('PROVIDER_CONNECTION_RECOVERED')).toHaveLength(0);
  });

  it('a recovery is recorded after notifications were switched off during the outage', async () => {
    await enableNotifications();
    await notificationService.dispatch({ ...lost });
    await notificationService.updateSettings({ enabled: false });
    await notificationService.dispatch({ ...recovered });
    expect(await isProviderDown('cloudflare')).toBe(false);
  });

  it('an outage is recorded when its own message is off, and nothing is sent', async () => {
    await enableNotifications({ notifyConnectionLost: false });
    await notificationService.dispatch({ ...lost });
    expect(await isProviderDown('cloudflare')).toBe(true);
    expect(await deliveries()).toHaveLength(0);
  });
});

describe('a failing job', () => {
  const delays = async (runs: number) => {
    const seconds: number[] = [];
    for (let i = 0; i < runs; i++) {
      const job = await getJob();
      await executeDDNSJob(job.id);
      const { nextExecutionAt, lastExecutionAt } = await getJob();
      seconds.push(Math.round((nextExecutionAt!.getTime() - lastExecutionAt!.getTime()) / 1000));
    }
    return seconds;
  };
  const breakProvider = () => (stub.cloudflare = { status: 400, code: 9999, message: 'refused' });

  it('waits twice as long after each failure, up to one hour, and starts over after a success', async () => {
    await createRecord('a');
    await createJob('a');
    breakProvider();
    expect(await delays(8)).toEqual([60, 120, 240, 480, 960, 1920, 3600, 3600]);

    stub.cloudflare = null;
    expect(await delays(1)).toEqual([300]);
    expect(await getJob()).toMatchObject({ status: 'SUCCESS', failureCount: 0 });
    stub.ipv4 = '192.0.2.77';
    breakProvider();
    expect(await delays(1)).toEqual([60]);
  });

  it('is reported once until it works again', async () => {
    await enableNotifications();
    await createRecord('a');
    const job = await createJob('a');
    const errors = () => prisma.auditLog.count({ where: { action: 'DNS_UPDATE', severity: 'ERROR' } });
    breakProvider();
    await delays(3);
    expect(await errors()).toBe(1);
    await settleNotifications();
    await prisma.notificationDelivery.deleteMany(); // the queue would hide repeats within its time window
    await executeDDNSJob(job.id);
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(0);
    expect(await prisma.ddnsExecution.count({ where: { status: 'FAILED' } })).toBe(4);

    stub.cloudflare = null;
    await executeDDNSJob(job.id);
    stub.ipv4 = '192.0.2.77';
    breakProvider();
    await executeDDNSJob(job.id);
    expect(await errors()).toBe(2);
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(1);
  });

  it('every failed call still counts toward the outage threshold', async () => {
    await enableNotifications({ errorThreshold: 3 });
    await createRecord('a');
    const job = await createJob('a');
    stub.cloudflare = { status: 503, code: 503, message: '503 unavailable' };
    for (let i = 0; i < 3; i++) await executeDDNSJob(job.id);
    await settleNotifications();
    expect(await isProviderDown('cloudflare')).toBe(true);
  });

  it('runs again at once after it is edited', async () => {
    await createRecord('a');
    const job = await createJob('a');
    breakProvider();
    await delays(4);
    await updateJob(jsonRequest('PATCH', `/api/jobs/${job.id}`, { name: 'fixed' }), { params: Promise.resolve({ id: job.id }) });
    expect(await getJob()).toMatchObject({ failureCount: 0, nextExecutionAt: null });
  });
});

describe('deduplication tells sources apart', () => {
  it.each([
    ['agents', { type: 'AGENT_STATUS_CHANGED', severity: 'INFO' }, { agentId: 'a1' }, { agentId: 'a2' }],
    ['the A and AAAA records of one name', { type: 'DNS_UPDATE_FAILED', severity: 'ERROR', domain: 'x.example.com' }, { recordId: 'r4' }, { recordId: 'r6' }],
  ] as const)('%s do not silence each other, but a repeat is still dropped', async (_name, event, first, second) => {
    await enableNotifications({ cooldownSeconds: 60 });
    const send = (source: object) => notificationService.dispatch({ ...event, ...source, title: 't', description: 'd' });
    expect(await send(first)).toBe(true);
    expect(await send(second)).toBe(true);
    expect(await send(first)).toBe(false);
    expect(await deliveries(event.type)).toHaveLength(2);
  });

  it('failures of an A and an AAAA job of the same name are both sent', async () => {
    await enableNotifications({ cooldownSeconds: 60 });
    await createRecord('v4');
    await createRecord('v6', { type: 'AAAA' });
    await prisma.dnsRecord.updateMany({ data: { name: 'home.example.com' } });
    const jobs = [await createJob('v4'), await createJob('v6', { ipVersion: 'IPv6' })];
    stub.cloudflare = { status: 400, code: 9999, message: 'refused' };
    for (const job of jobs) await executeDDNSJob(job.id);
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(2);
  });
});

describe('log retention', () => {
  const DAY = 86_400_000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
  afterEach(() => void delete process.env.LOG_RETENTION_DAYS);

  async function addLogs(...ages: number[]) {
    await createRecord('a');
    const job = await createJob('a');
    for (const age of ages) {
      await prisma.ddnsExecution.create({ data: { jobId: job.id, detectedIp: 'x', status: 'SUCCESS', executedAt: daysAgo(age) } });
      await prisma.auditLog.create({ data: { action: 'x', description: 'x', createdAt: daysAgo(age) } });
      await prisma.ipHistory.create({ data: { recordId: 'a', newIp: 'x', source: 'SERVER_IP', changedAt: daysAgo(age) } });
    }
  }
  const counts = () => Promise.all([prisma.ddnsExecution.count(), prisma.auditLog.count(), prisma.ipHistory.count()]);

  it('deletes rows older than 90 days by default', async () => {
    await addLogs(1, 89, 91, 400);
    await pruneOldLogs();
    expect(await counts()).toEqual([2, 2, 2]);
  });

  it.each([
    ['30', [1, 1, 1]],
    ['0', [2, 2, 2]], // not usable, so the default applies
    ['soon', [2, 2, 2]],
  ])('LOG_RETENTION_DAYS=%s', async (value, expected) => {
    process.env.LOG_RETENTION_DAYS = value;
    await addLogs(1, 89, 91);
    await pruneOldLogs();
    expect(await counts()).toEqual(expected);
  });

  it('keeps the last known IP change of a record however old it is', async () => {
    await addLogs(200, 300);
    await pruneOldLogs();
    expect(await counts()).toEqual([0, 0, 1]);
    expect((await prisma.ipHistory.findFirstOrThrow()).changedAt.getTime()).toBeGreaterThan(daysAgo(201).getTime());
  });
});
