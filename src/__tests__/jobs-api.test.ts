import { describe, expect, it } from 'vitest';
import { POST } from '@/app/api/jobs/route';
import { DELETE, PATCH } from '@/app/api/jobs/[id]/route';
import prisma from '@/lib/prisma';
import { createAgent, createJob, createRecord, jsonRequest, setupApp } from '../../test-support/app';

setupApp();

async function create(body: unknown) {
  const res = await POST(jsonRequest('POST', '/api/jobs', body));
  return { status: res.status, body: await res.json() };
}
async function update(id: string, body: unknown) {
  const res = await PATCH(jsonRequest('PATCH', `/api/jobs/${id}`, body), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
}
async function remove(id: string) {
  return (await DELETE(jsonRequest('DELETE', `/api/jobs/${id}`), { params: Promise.resolve({ id }) })).status;
}
const isManaged = async (id: string) =>
  (await prisma.dnsRecord.findUniqueOrThrow({ where: { id } })).isManaged;

describe('BUG-04: job validation', () => {
  it.each([
    ['DB-01', 'A', 'IPv4'],
    ['DB-02', 'AAAA', 'IPv6'],
  ])('%s: accepts %s + %s and marks the record managed', async (_id, type, ipVersion) => {
    await createRecord('r', { type, isManaged: false });
    const { status, body } = await create({ name: ' Home ', recordId: 'r', ipVersion });
    expect(status).toBe(200);
    expect(body.job).toMatchObject({ name: 'Home', ipVersion, record: { isManaged: true } });
  });

  it('derives the IP version from the record when it is omitted', async () => {
    await createRecord('r', { type: 'AAAA' });
    expect((await create({ name: 'x', recordId: 'r' })).body.job.ipVersion).toBe('IPv6');
  });

  it.each([
    ['DB-03', 'A', 'IPv6'],
    ['DB-04', 'AAAA', 'IPv4'],
    ['DB-05', 'CNAME', 'IPv4'],
    ['DB-05', 'CNAME', 'IPv6'],
    ['DB-05', 'TXT', 'IPv4'],
    ['DB-05', 'TXT', 'IPv6'],
    ['DB-05', 'MX', 'IPv4'],
    ['DB-05', 'MX', 'IPv6'],
  ])('%s: rejects %s + %s', async (_id, type, ipVersion) => {
    await createRecord('r', { type, content: 'x', isManaged: false });
    expect((await create({ name: 'x', recordId: 'r', ipVersion })).status).toBe(400);
    expect(await prisma.ddnsJob.count()).toBe(0);
    expect(await isManaged('r')).toBe(false);
  });

  it.each([
    ['DB-06 unknown agent', { sourceMode: 'REMOTE_AGENT', remoteAgentId: 'ghost' }],
    ['DB-06 missing agent', { sourceMode: 'REMOTE_AGENT' }],
    ['DB-07 source mode', { sourceMode: 'CARRIER_PIGEON' }],
    ['DB-08 text interval', { intervalSeconds: '300' }],
    ['DB-08 fractional interval', { intervalSeconds: 60.5 }],
    ['DB-08 negative interval', { intervalSeconds: -5 }],
    ['DB-08 zero interval', { intervalSeconds: 0 }],
    ['DB-08 oversized interval', { intervalSeconds: 1e12 }],
    ['DB-09 blank name', { name: '   ' }],
    ['non-text name', { name: 42 }],
    ['unknown IP version', { ipVersion: 'IPv5' }],
    ['text enabled flag', { enabled: 'false' }],
    ['missing record id', { recordId: undefined }],
  ])('%s: rejected with 400 and a message', async (_label, override) => {
    await createRecord('r', { isManaged: false });
    const { status, body } = await create({ name: 'x', recordId: 'r', ...override });
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
    expect(await prisma.ddnsJob.count()).toBe(0);
    expect(await isManaged('r')).toBe(false);
  });

  it('rejects malformed JSON with 400 and an unknown record with 404', async () => {
    expect((await create('{oops')).status).toBe(400);
    expect((await create({ name: 'x', recordId: 'ghost' })).status).toBe(404);
  });

  it('raises intervals below the 30-second minimum', async () => {
    await createRecord('r');
    expect((await create({ name: 'x', recordId: 'r', intervalSeconds: 5 })).body.job.intervalSeconds).toBe(30);
  });

  it('does not link an agent to a SERVER_IP job', async () => {
    await createRecord('r');
    await createAgent();
    const { body } = await create({ name: 'x', recordId: 'r', remoteAgentId: 'agent-1' });
    expect(body.job.remoteAgentId).toBeNull();
  });

  it.each([
    [{ ipVersion: 'IPv6' }],
    [{ sourceMode: 'REMOTE_AGENT' }],
    [{ sourceMode: 'REMOTE_AGENT', remoteAgentId: 'ghost' }],
    [{ name: ' ' }],
    [{ name: null }],
    [{ intervalSeconds: 'soon' }],
    [{ enabled: 1 }],
    [null],
  ])('DB-10: PATCH %j is rejected and changes nothing', async (patch) => {
    await createRecord('r');
    const job = await createJob('r');
    expect((await update(job.id, patch)).status).toBe(400);
    expect(await prisma.ddnsJob.findUnique({ where: { id: job.id } })).toEqual(job);
  });

  it('DB-10: PATCH validates the merged result and clears the agent when leaving REMOTE_AGENT', async () => {
    await createRecord('r');
    await createAgent();
    const job = await createJob('r');
    const linked = await update(job.id, { sourceMode: 'REMOTE_AGENT', remoteAgentId: 'agent-1' });
    expect(linked.body.job).toMatchObject({ sourceMode: 'REMOTE_AGENT', remoteAgentId: 'agent-1' });
    expect((await update(job.id, { intervalSeconds: 600 })).body.job.remoteAgentId).toBe('agent-1');
    expect((await update(job.id, { remoteAgentId: null })).status).toBe(400);
    expect((await update(job.id, { sourceMode: 'SERVER_IP' })).body.job.remoteAgentId).toBeNull();
  });

  it('lets a job that is already invalid be paused, but not enabled', async () => {
    await createRecord('r');
    const job = await createJob('r', { ipVersion: 'IPv6' });
    expect((await update(job.id, { enabled: false })).status).toBe(200);
    expect((await update(job.id, { enabled: true })).status).toBe(400);
  });

  it('returns 404 for unknown jobs', async () => {
    expect((await update('ghost', { enabled: false })).status).toBe(404);
    expect(await remove('ghost')).toBe(404);
  });
});

describe('BUG-05: job writes are atomic', () => {
  // Triggers make a chosen statement fail inside SQLite itself, after earlier statements succeeded
  async function withFailing(event: string, run: () => Promise<void>) {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_write BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'forced failure'); END`
    );
    try {
      await run();
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_write');
    }
  }

  it('DB-11: a failed job insert leaves the record unmanaged', async () => {
    await createRecord('r', { isManaged: false });
    await withFailing('INSERT ON "DdnsJob"', async () => {
      expect((await create({ name: 'x', recordId: 'r' })).status).toBe(500);
    });
    expect(await isManaged('r')).toBe(false);
  });

  it('DB-11: a failed record update rolls back the inserted job', async () => {
    await createRecord('r', { isManaged: false });
    await withFailing('UPDATE ON "DnsRecord"', async () => {
      expect((await create({ name: 'x', recordId: 'r' })).status).toBe(500);
    });
    expect(await prisma.ddnsJob.count()).toBe(0);
    expect((await create({ name: 'x', recordId: 'r' })).status).toBe(200);
  });

  it('DB-12/13: deleting one of several jobs keeps the record managed and the others intact', async () => {
    await createRecord('r', { isManaged: false });
    const first = (await create({ name: 'one', recordId: 'r' })).body.job;
    const second = (await create({ name: 'two', recordId: 'r' })).body.job;
    expect(await remove(first.id)).toBe(200);
    expect(await isManaged('r')).toBe(true);
    expect(await prisma.ddnsJob.findMany({ select: { id: true } })).toEqual([{ id: second.id }]);

    expect(await remove(second.id)).toBe(200);
    expect(await isManaged('r')).toBe(true); // the record itself is still managed by PulseDNS
  });

  it('six creates at the same time all succeed', async () => {
    await createRecord('r');
    const created = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => create({ name: `job ${n}`, recordId: 'r' })));
    expect(created.map((c) => c.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await prisma.ddnsJob.count()).toBe(6);
  });

  it('concurrent creates and deletes leave no orphans', async () => {
    await createRecord('r');
    const created = await Promise.all([1, 2, 3].map((n) => create({ name: `job ${n}`, recordId: 'r' })));
    expect(created.map((c) => c.status)).toEqual([200, 200, 200]);
    const id = created[0].body.job.id;
    expect((await Promise.all([remove(id), remove(id)])).sort()).toEqual([200, 404]);
    expect(await prisma.$queryRawUnsafe('PRAGMA foreign_key_check')).toEqual([]);
  });
});
