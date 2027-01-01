import { describe, expect, it } from 'vitest';
import { POST as verifyToken } from '@/app/api/providers/cloudflare/verify/route';
import { POST as refreshRecords } from '@/app/api/records/refresh/route';
import { POST as syncZones } from '@/app/api/zones/route';
import { decryptText } from '@/lib/crypto';
import { executeDDNSJob } from '@/lib/ddns-engine';
import prisma from '@/lib/prisma';
import { createJob, createRecord, deliveries, enableNotifications, jsonRequest, providerCalls, setupApp, stub } from '../../test-support/app';

setupApp();

const sync = () => syncZones(jsonRequest('POST', '/api/zones'));
const connect = (body: object) => verifyToken(jsonRequest('POST', '/api/providers/cloudflare/verify', { name: 'New', ...body }));
const record = (id: string) => prisma.dnsRecord.findUniqueOrThrow({ where: { id } });
const remote = (id: string, overrides = {}) => {
  stub.records[id] = { id, zone_id: 'zone-1', name: `${id}.example.com`, type: 'A', content: '192.0.2.1', proxied: false, ttl: 1, ...overrides };
};
const savedToken = async () => {
  const p = await prisma.providerIntegration.findFirstOrThrow();
  return JSON.parse(decryptText(p.encryptedCredentials, p.iv, p.tag)).apiToken;
};

describe('reading every page from Cloudflare', () => {
  it('syncs more than 50 zones and more than 100 records, and only A and AAAA', async () => {
    for (let i = 1; i <= 120; i++) stub.zones.push({ id: `extra-${i}`, name: `extra-${i}.example`, status: 'active', paused: false });
    for (let i = 1; i <= 250; i++) remote(`r${i}`, i % 2 ? {} : { type: 'AAAA', content: '2001:db8::1' });
    remote('txt', { type: 'TXT', content: 'hello' });
    expect(await (await sync()).json()).toMatchObject({ success: true }); // shows the reason when it fails
    expect(await prisma.dnsZone.count({ where: { providerId: 'provider-1', id: { not: 'z1' } } })).toBe(121);
    expect(await prisma.dnsRecord.count()).toBe(250);
    expect(await prisma.dnsRecord.count({ where: { type: 'TXT' } })).toBe(0);
  });

  it('connecting a token reads every page too', async () => {
    await prisma.providerIntegration.deleteMany();
    for (let i = 1; i <= 101; i++) remote(`r${i}`);
    const res = await connect({ apiToken: 'cf-test-token' });
    expect(await res.json()).toMatchObject({ success: true, zoneCount: 1, recordCount: 101 });
  });
});

describe('records deleted at Cloudflare', () => {
  // Rows written by a sync are keyed by provider, zone and record
  const ID = 'provider-1_zone-1_gone';
  async function syncedRecord() {
    remote('gone');
    remote('kept');
    await sync();
    await prisma.dnsRecord.updateMany({ data: { createdAt: new Date(Date.now() - 1000) } });
    delete stub.records.gone;
  }

  it('marks the record as missing and keeps it, its job and its history', async () => {
    await syncedRecord();
    const job = await createJob(ID);
    await sync();
    expect((await record(ID)).reconcileError).toMatch(/no longer exists/);
    expect((await record('provider-1_zone-1_kept')).reconcileError).toBeNull();
    expect(await prisma.ddnsJob.count({ where: { id: job.id } })).toBe(1);
  });

  it('clears the mark when the record is back', async () => {
    await syncedRecord();
    await sync();
    remote('gone');
    await sync();
    expect((await record(ID)).reconcileError).toBeNull();
  });

  it('a refresh of one record marks it as well', async () => {
    await syncedRecord();
    const refresh = () => refreshRecords(jsonRequest('POST', '/api/records/refresh', { ids: [ID] }));
    await refresh();
    expect((await record(ID)).reconcileError).toMatch(/no longer exists/);
    remote('gone');
    await refresh();
    expect((await record(ID)).reconcileError).toBeNull();
  });

  it('marks nothing when one of the pages could not be read', async () => {
    for (let i = 1; i <= 150; i++) remote(`r${i}`);
    await sync();
    await prisma.dnsRecord.updateMany({ data: { createdAt: new Date(Date.now() - 1000) } });
    delete stub.records.r1;
    stub.failPage = 2;
    expect((await sync()).status).toBe(502);
    expect(await prisma.dnsRecord.count({ where: { reconcileError: { not: null } } })).toBe(0);

    stub.failPage = null;
    await sync();
    expect(await prisma.dnsRecord.count({ where: { reconcileError: { not: null } } })).toBe(1);
  });

  it('one unreadable zone does not stop the others', async () => {
    stub.zones.unshift({ id: 'broken', name: 'broken.example', status: 'active', paused: false });
    stub.cloudflare = { status: 403, code: 10000, message: 'no access' };
    stub.failId = 'dns_records';
    stub.failZone = 'broken';
    remote('kept');
    const res = await sync();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('broken.example');
    expect(await prisma.dnsRecord.count()).toBe(1);
  });

  it('copies a zone completely or not at all', async () => {
    remote('first');
    remote('unusable', { name: undefined });
    expect((await sync()).status).toBe(502);
    expect(await prisma.dnsRecord.count()).toBe(0);
  });

  it('the job of a record marked by a sync still reports the failure once', async () => {
    await enableNotifications();
    await syncedRecord();
    await prisma.dnsRecord.update({ where: { id: ID }, data: { isManaged: true, content: stub.ipv4, lastDetectedIp: stub.ipv4, nextReconcileAt: new Date(Date.now() + 3_600_000) } });
    const job = await createJob(ID);
    await sync();
    expect(await executeDDNSJob(job.id)).toMatchObject({ status: 'FAILED' });
    await executeDDNSJob(job.id);
    expect(await deliveries('DNS_UPDATE_FAILED')).toHaveLength(1);
  });
});

describe('connecting a second Cloudflare token', () => {
  it('is refused without confirmation and leaves the saved token alone', async () => {
    const res = await connect({ apiToken: 'cf-test-token-2' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'PROVIDER_EXISTS', error: expect.stringContaining('"Test"') });
    expect(await savedToken()).toBe('cf-test-token');
    expect(providerCalls()).toHaveLength(0);
  });

  it('replaces the token when confirmed, keeps the records, and retries jobs that were failing', async () => {
    await createRecord('a');
    const job = await createJob('a');
    await prisma.ddnsJob.update({ where: { id: job.id }, data: { status: 'FAILED', failureCount: 5, nextExecutionAt: new Date(Date.now() + 3_600_000) } });
    const res = await connect({ apiToken: 'cf-test-token-2', replace: true });
    expect(res.status).toBe(200);
    expect(await savedToken()).toBe('cf-test-token-2');
    expect(await prisma.providerIntegration.count()).toBe(1);
    expect(await prisma.ddnsJob.findFirstOrThrow()).toMatchObject({ failureCount: 0, nextExecutionAt: null });
  });
});
