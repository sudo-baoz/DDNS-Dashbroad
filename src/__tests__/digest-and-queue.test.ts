import { describe, expect, it, vi } from 'vitest';
import { notificationService, processNotificationQueueBatch, recoverInterruptedDeliveries } from '@/lib/notifications';
import prisma from '@/lib/prisma';
import { createJob, createRecord, deliveries, enableNotifications, stub, setupApp } from '../../test-support/app';

setupApp();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-06-15T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const settings = () => prisma.notificationSetting.findUniqueOrThrow({ where: { id: 'default' } });
const digest = (now = NOW) => notificationService.generatePeriodicDigest(now);

async function enableDigest(schedule: 'daily' | 'weekly', overrides = {}) {
  await enableNotifications({ periodicSummaryEnabled: true, periodicSummarySchedule: schedule, ...overrides });
}

async function addExecutions(...executedAt: Date[]) {
  await createRecord('a');
  const job = await createJob('a');
  await prisma.ddnsExecution.createMany({
    data: executedAt.map((at) => ({ jobId: job.id, detectedIp: '192.0.2.1', status: 'SUCCESS', executedAt: at })),
  });
  await prisma.ipHistory.createMany({
    data: executedAt.map((at) => ({ recordId: 'a', newIp: '192.0.2.1', source: 'SERVER_IP', changedAt: at })),
  });
}

async function digestFields() {
  const [delivery] = await deliveries('PERIODIC_SUMMARY');
  const embed = JSON.parse(delivery.payloadJson).embeds[0];
  return {
    description: embed.description as string,
    ...(Object.fromEntries(embed.fields.map((f: any) => [f.name, f.value])) as Record<string, string>),
  } as Record<string, string>;
}

describe('BUG-06: digest period', () => {
  it('NT-01/04: the daily digest counts the last 24 hours only', async () => {
    await enableDigest('daily');
    await addExecutions(ago(HOUR), ago(3 * DAY), ago(8 * DAY));
    expect(await digest()).toBe(true);
    expect(await digestFields()).toMatchObject({
      description: expect.stringContaining('24 hours'),
      'Successful Updates (24h)': '1',
      'IP Changes (24h)': '1',
    });
  });

  it('NT-02/04: the weekly digest counts the last 7 days and nothing older', async () => {
    await enableDigest('weekly');
    await addExecutions(ago(HOUR), ago(3 * DAY), ago(8 * DAY));
    expect(await digest()).toBe(true);
    expect(await digestFields()).toMatchObject({
      description: expect.stringContaining('7 days'),
      'Successful Updates (7d)': '2',
      'IP Changes (7d)': '2',
    });
  });

  it('NT-03: the start is inclusive and the end exclusive, so adjoining digests never share a row', async () => {
    await enableDigest('daily');
    await addExecutions(ago(DAY), ago(DAY + 1), ago(1), NOW);
    await digest();
    expect(await digestFields()).toMatchObject({ 'Successful Updates (24h)': '2' });

    await prisma.notificationDelivery.deleteMany();
    expect(await digest(new Date(NOW.getTime() + DAY + 7 * 60 * 1000))).toBe(true);
    expect(await digestFields()).toMatchObject({ 'Successful Updates (24h)': '1' });
    expect((await settings()).lastSummaryAt).toEqual(new Date(NOW.getTime() + DAY));
  });

  it.each([
    ['daily', DAY],
    ['weekly', 7 * DAY],
  ] as const)('the %s digest is sent again only after its full interval', async (schedule, interval) => {
    await enableDigest(schedule);
    expect(await digest()).toBe(true);
    expect(await digest(new Date(NOW.getTime() + interval - 1))).toBe(false);
    expect(await digest(new Date(NOW.getTime() + interval))).toBe(true);
    expect(await deliveries('PERIODIC_SUMMARY')).toHaveLength(2);
  });

  it('NT-05: a digest that could not be enqueued stays due', async () => {
    await enableDigest('weekly');
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_enqueue BEFORE INSERT ON "NotificationDelivery" BEGIN SELECT RAISE(ABORT, 'disk full'); END`
    );
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await digest()).toBe(false);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_enqueue');
    }
    expect(errorLog).toHaveBeenCalled();
    expect((await settings()).lastSummaryAt).toBeNull();
    expect(await digest()).toBe(true);
  });

  it('NT-06: lastSummaryAt records the end of the enqueued period, before delivery', async () => {
    await enableDigest('daily');
    await digest(new Date(NOW.getTime() + 4 * 60 * 1000));
    expect((await settings()).lastSummaryAt).toEqual(NOW);
    expect(await deliveries('PERIODIC_SUMMARY')).toMatchObject([{ status: 'PENDING', attemptCount: 0 }]);
  });

  it('NT-10: overlapping checks, or a restart before lastSummaryAt is saved, enqueue one digest', async () => {
    await enableDigest('daily');
    await Promise.all([digest(), digest()]);
    await prisma.notificationSetting.update({ where: { id: 'default' }, data: { lastSummaryAt: null } });
    await digest(new Date(NOW.getTime() + 60_000));
    expect(await deliveries('PERIODIC_SUMMARY')).toHaveLength(1);
  });

  it('NT-13: nothing is enqueued while notifications or digests are off', async () => {
    await enableDigest('daily', { enabled: false });
    expect(await digest()).toBe(false);
    await enableDigest('daily', { periodicSummaryEnabled: false });
    expect(await digest()).toBe(false);
    expect(await deliveries()).toHaveLength(0);
  });

  it('NT-14: a digest without activity reports zeros', async () => {
    await enableDigest('daily');
    await digest();
    expect(await digestFields()).toMatchObject({
      'Successful Updates (24h)': '0',
      'Failed Updates (24h)': '0',
      'IP Changes (24h)': '0',
    });
  });

  it('claims a provider is verified only with a recent successful call and no open outage', async () => {
    await enableDigest('daily');
    await digest();
    expect((await digestFields())['Provider Status']).toBe('0 of 1 verified');

    await prisma.providerIntegration.updateMany({ data: { lastVerifiedAt: new Date(NOW.getTime() + HOUR) } });
    await prisma.notificationDelivery.deleteMany();
    await digest(new Date(NOW.getTime() + DAY));
    expect((await digestFields())['Provider Status']).toBe('1 of 1 verified');

    await prisma.notificationState.create({ data: { key: 'provider:cloudflare:connection', state: 'DOWN' } });
    await prisma.providerIntegration.updateMany({ data: { lastVerifiedAt: new Date(NOW.getTime() + 2 * DAY) } });
    await prisma.notificationDelivery.deleteMany();
    await digest(new Date(NOW.getTime() + 2 * DAY));
    expect((await digestFields())['Provider Status']).toBe('0 of 1 verified');
  });
});

describe('Notification delivery states', () => {
  async function enqueueOne() {
    await enableNotifications();
    await notificationService.dispatch({ type: 'JOB_STATUS_CHANGED', severity: 'INFO', title: 't', description: 'd' });
  }
  const only = async () => (await deliveries())[0];
  const makeDue = () => prisma.notificationDelivery.updateMany({ data: { nextAttemptAt: new Date(0) } });
  const discordCalls = () => stub.requests.filter((r: any) => r.service === 'discord').length;

  it('NT-07: HTTP 429 waits for the time Discord asks for', async () => {
    await enqueueOne();
    stub.discord = { status: 429, headers: { 'Retry-After': '120' }, body: { retry_after: 120 } };
    await processNotificationQueueBatch();
    const delivery = await only();
    expect(delivery).toMatchObject({ status: 'RETRYING', attemptCount: 1 });
    const waitMs = delivery.nextAttemptAt.getTime() - Date.now();
    expect(waitMs).toBeGreaterThan(110_000);
    expect(waitMs).toBeLessThanOrEqual(120_000);
  });

  it('NT-08/15: HTTP 500 is retried and succeeds later', async () => {
    await enqueueOne();
    stub.discord = { status: 500, body: { message: 'oops' } };
    await processNotificationQueueBatch();
    expect(await only()).toMatchObject({ status: 'RETRYING' });

    stub.discord = null;
    await makeDue();
    expect(await processNotificationQueueBatch()).toBe(1);
    expect(await only()).toMatchObject({ status: 'SENT', attemptCount: 2, lastError: null });
  });

  it('NT-16: a revoked webhook fails permanently, and exhausted retries end as FAILED', async () => {
    await enqueueOne();
    stub.discord = { status: 404, body: { message: 'Unknown Webhook' } };
    await processNotificationQueueBatch();
    expect(await only()).toMatchObject({ status: 'FAILED', responseCode: 404, attemptCount: 1 });

    await prisma.notificationDelivery.updateMany({ data: { status: 'RETRYING', attemptCount: 4 } });
    stub.discord = { status: 500, body: {} };
    await makeDue();
    await processNotificationQueueBatch();
    expect(await only()).toMatchObject({ status: 'FAILED', attemptCount: 5 });
    await processNotificationQueueBatch();
    expect(discordCalls()).toBe(2);
  });

  it('NT-09: pending and interrupted deliveries are sent after a restart', async () => {
    await enqueueOne();
    await prisma.notificationDelivery.create({
      data: {
        eventType: 'SYSTEM_STARTUP',
        title: 'interrupted',
        description: 'd',
        payloadJson: '{"embeds":[]}',
        status: 'SENDING',
        attemptCount: 1,
      },
    });
    await recoverInterruptedDeliveries();
    expect(await processNotificationQueueBatch()).toBe(2);
    expect((await deliveries()).map((d) => d.status)).toEqual(['SENT', 'SENT']);
  });
});
