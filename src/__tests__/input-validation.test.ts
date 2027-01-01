import { describe, expect, it } from 'vitest';
import { PATCH as patchSettings } from '@/app/api/notifications/settings/route';
import { PATCH as patchRecord, POST as postRecord } from '@/app/api/records/route';
import prisma from '@/lib/prisma';
import { createRecord, jsonRequest, providerCalls, setupApp } from '../../test-support/app';

setupApp();

describe('PATCH /api/notifications/settings', () => {
  const patch = (body: unknown) => patchSettings(jsonRequest('PATCH', '/api/notifications/settings', body));

  it.each([
    ['enabled', 'yes'],
    ['minSeverity', 'LOUD'],
    ['cooldownSeconds', -1],
    ['cooldownSeconds', '60'],
    ['cooldownSeconds', 1.5],
    ['errorThreshold', 0],
    ['timezone', 'Mars/Olympus'],
    ['quietHoursStart', '25:00'],
    ['quietHoursEnd', 'late'],
    ['periodicSummarySchedule', 'hourly'],
    ['avatarUrl', 'javascript:alert(1)'],
    ['botName', ''],
    ['botName', 'x'.repeat(81)],
    ['notifyIpChange', 1],
    ['webhookUrl', 5],
  ])('refuses %s = %j and saves nothing', async (field, value) => {
    const res = await patch({ enabled: true, [field]: value });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBeTruthy();
    expect(await prisma.notificationSetting.count({ where: { enabled: true } })).toBe(0);
  });

  it.each(['text', null, []])('refuses a body that is not an object: %j', async (body) => {
    expect((await patch(body)).status).toBe(400);
  });

  it('accepts what the form sends', async () => {
    const values = {
      enabled: false, botName: 'Home', avatarUrl: null, minSeverity: 'WARN', cooldownSeconds: 0, errorThreshold: 5,
      timezone: 'Europe/Berlin', quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00',
      periodicSummaryEnabled: true, periodicSummarySchedule: 'weekly', notifyIpChange: false,
    };
    const res = await patch(values);
    expect(res.status).toBe(200);
    expect((await res.json()).settings).toMatchObject(values);
  });
});

describe('/api/records', () => {
  const create = (body: object) =>
    postRecord(jsonRequest('POST', '/api/records', { zoneId: 'z1', name: 'a', type: 'A', content: '192.0.2.1', ...body }));
  const edit = (body: object) => patchRecord(jsonRequest('PATCH', '/api/records', { id: 'a', ...body }));
  const BAD = [
    ['ttl', 0],
    ['ttl', 15],
    ['ttl', 86401],
    ['ttl', 90.5],
    ['ttl', '300'],
    ['proxied', 'yes'],
    ['isManaged', 'yes'],
  ] as const;

  it.each([...BAD, ['name', ''], ['name', 5], ['name', 'a b'], ['name', 'x'.repeat(256)], ['content', 5], ['zoneId', {}]] as const)(
    'creating refuses %s = %j without calling the provider',
    async (field, value) => {
      const res = await create({ [field]: value });
      expect(res.status).toBe(400);
      expect(providerCalls()).toHaveLength(0);
      expect(await prisma.dnsRecord.count()).toBe(0);
    }
  );

  it.each([...BAD, ['content', ''], ['content', 5]] as const)('editing refuses %s = %j without calling the provider', async (field, value) => {
    const before = await createRecord('a');
    expect((await edit({ [field]: value })).status).toBe(400);
    expect(providerCalls()).toHaveLength(0);
    expect(await prisma.dnsRecord.findFirst()).toEqual(before);
  });

  it.each(['@', '*', '*.home', '_acme.sub', 'home.example.com'])('creating accepts the name %s', async (name) => {
    expect((await create({ name, ttl: 300, proxied: false })).status).toBe(200);
  });

  it('editing accepts a partial change', async () => {
    await createRecord('a');
    expect((await edit({ ttl: 1 })).status).toBe(200);
    expect((await edit({ isManaged: false })).status).toBe(200);
  });
});
