import { describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/agent/update/route';
import { runDueDDNSJobs } from '@/lib/ddns-engine';
import prisma from '@/lib/prisma';
import {
  AGENT_TOKEN,
  createAgent,
  createJob,
  createRecord,
  deliveries,
  enableNotifications,
  jsonRequest,
  providerCalls,
  stub,
  setupApp,
} from '../../test-support/app';

setupApp();

async function report(body: unknown, headers = {}) {
  const res = await POST(
    jsonRequest('POST', '/api/agent/update', body, { Authorization: `Bearer ${AGENT_TOKEN}`, ...headers })
  );
  return { status: res.status, body: await res.json() };
}

const agent = () => prisma.remoteAgent.findUniqueOrThrow({ where: { id: 'agent-1' } });
const content = async (id: string) =>
  (await prisma.dnsRecord.findUniqueOrThrow({ where: { id } })).content;

async function dualStackJobs() {
  await createAgent();
  await createRecord('a');
  await createRecord('aaaa', { type: 'AAAA' });
  const v4 = await createJob('a', { sourceMode: 'REMOTE_AGENT', remoteAgentId: 'agent-1' });
  const v6 = await createJob('aaaa', {
    sourceMode: 'REMOTE_AGENT',
    remoteAgentId: 'agent-1',
    ipVersion: 'IPv6',
  });
  return { v4, v6 };
}

describe('BUG-01: agent reports keep IPv4 and IPv6 apart', () => {
  it('AG-01/04/18: an IPv4 report leaves the stored IPv6 address and timestamp alone', async () => {
    await createAgent();
    await report({ ipv6: '2001:db8::10' });
    const before = await agent();
    const { body } = await report({ ipv4: '192.0.2.10' });

    expect(body).toMatchObject({ success: true, ipAccepted: true, reported: { ipv4: '192.0.2.10', ipv6: null } });
    const after = await agent();
    expect(after).toMatchObject({ lastReportedIPv4: '192.0.2.10', lastReportedIPv6: '2001:db8::10' });
    expect(after.lastReportedIPv6At).toEqual(before.lastReportedIPv6At);
    expect(after.lastReportedIPv4At!.getTime()).toBeGreaterThanOrEqual(before.lastReportedIPv6At!.getTime());
  });

  it('AG-02/05: an IPv6 report leaves the stored IPv4 address alone', async () => {
    await createAgent();
    await report({ ipv4: '192.0.2.10' });
    await report({ ipv6: '2001:DB8:0:0::10' });
    expect(await agent()).toMatchObject({ lastReportedIPv4: '192.0.2.10', lastReportedIPv6: '2001:db8::10' });
  });

  it('AG-03/08: a dual-stack report updates both the A and the AAAA record', async () => {
    await dualStackJobs();
    const { body } = await report({ ipv4: '192.0.2.10', ipv6: '2001:db8::10' });

    expect(body).toMatchObject({
      success: true,
      status: 'SUCCESS',
      summary: { total: 2, succeeded: 2, failed: 0, unchanged: 0 },
    });
    expect(await content('a')).toBe('192.0.2.10');
    expect(await content('aaaa')).toBe('2001:db8::10');
    expect(stub.records['cf-aaaa'].content).toBe('2001:db8::10');
  });

  it('AG-06/07: a report only triggers jobs of its own family', async () => {
    const { v4, v6 } = await dualStackJobs();
    const first = await report({ ipv4: '192.0.2.10' });
    expect(first.body.jobsExecuted.map((j: any) => j.jobId)).toEqual([v4.id]);
    expect((await prisma.ddnsJob.findUniqueOrThrow({ where: { id: v6.id } })).status).toBe('IDLE');

    const second = await report({ ipv6: '2001:db8::10' });
    expect(second.body.jobsExecuted.map((j: any) => j.jobId)).toEqual([v6.id]);
    expect(await prisma.ddnsExecution.count({ where: { status: 'FAILED' } })).toBe(0);
  });

  it.each([
    ['192.0.2.10', { lastReportedIPv4: '192.0.2.10', lastReportedIPv6: null }],
    ['2001:db8::10', { lastReportedIPv4: null, lastReportedIPv6: '2001:db8::10' }],
  ])('AG-09: the legacy payload {"ip": "%s"} is stored under its own family', async (ip, stored) => {
    await createAgent();
    const { status, body } = await report({ ip });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, reportedIp: ip });
    expect(await agent()).toMatchObject({ ...stored, lastReportedIp: ip });
  });

  it('an old private address already stored for an agent is not written to DNS', async () => {
    const { v4 } = await dualStackJobs();
    await prisma.remoteAgent.update({ where: { id: 'agent-1' }, data: { lastReportedIPv4: '127.0.0.1' } });
    const results = await runDueDDNSJobs();
    expect(results.find((r) => r.jobId === v4.id)).toMatchObject({ status: 'FAILED' });
    expect(providerCalls('PATCH')).toHaveLength(0);
    expect(await content('a')).toBe('192.0.2.1');
  });

  it.each([
    [{ ip: 'not-an-ip' }],
    [{ ip: 12345 }],
    [{ ipv4: '2001:db8::10' }],
    [{ ipv6: '192.0.2.10' }],
    [{ ipv4: '192.0.2.10', ipv6: 'garbage' }],
    [['192.0.2.10']],
    ['{broken'],
    // No address: the connection's own address is never used instead
    [{}],
    [''],
    [{ ip: '127.0.0.1' }],
    [{ ipv4: '192.168.1.20' }],
    [{ ipv4: '100.64.0.1' }],
    [{ ipv4: '169.254.1.1' }],
    [{ ipv6: 'fd00::1' }],
    [{ ipv6: 'fe80::1' }],
    [{ ip: '::ffff:10.0.0.1' }],
    [{ ipv4: '192.0.2.10', ipv6: '::1' }],
  ])('AG-10: rejects %j without storing anything', async (body) => {
    await dualStackJobs();
    const res = await report(body, { 'x-forwarded-for': '198.51.100.7' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, ipAccepted: false });
    expect(await agent()).toMatchObject({ lastReportedIPv4: null, lastReportedIPv6: null, lastSeenAt: null });
    expect(await prisma.ddnsExecution.count()).toBe(0);
  });

  it('AG-11: a job whose family was never reported waits instead of failing or borrowing the other family', async () => {
    const { v6 } = await dualStackJobs();
    await report({ ipv4: '192.0.2.10' });
    const results = await runDueDDNSJobs();

    expect(results.find((r) => r.jobId === v6.id)).toMatchObject({ status: 'WAITING_FOR_IP' });
    const job = await prisma.ddnsJob.findUniqueOrThrow({ where: { id: v6.id } });
    expect(job).toMatchObject({ status: 'WAITING_FOR_IP' });
    expect(job.lastError).toContain('IPv6');
    expect(await content('aaaa')).toBe('2001:db8::1');
  });

  it('AG-13: disabled jobs are not triggered', async () => {
    const { v4 } = await dualStackJobs();
    await prisma.ddnsJob.update({ where: { id: v4.id }, data: { enabled: false } });
    const { body } = await report({ ipv4: '192.0.2.10' });
    expect(body).toMatchObject({ status: 'NO_JOBS', summary: { total: 0 } });
    expect(providerCalls()).toHaveLength(0);
  });

  it('AG-14: simultaneous IPv4 and IPv6 reports both survive', async () => {
    await dualStackJobs();
    const responses = await Promise.all([report({ ipv4: '192.0.2.10' }), report({ ipv6: '2001:db8::10' })]);
    expect(responses.map((r) => r.body.status)).toEqual(['SUCCESS', 'SUCCESS']);
    expect(await agent()).toMatchObject({ lastReportedIPv4: '192.0.2.10', lastReportedIPv6: '2001:db8::10' });
    expect([await content('a'), await content('aaaa')]).toEqual(['192.0.2.10', '2001:db8::10']);
  });

  it('AG-15: after a restart the scheduler uses the stored address of each family', async () => {
    await dualStackJobs();
    stub.cloudflare = { status: 500, code: 10001, message: 'down' };
    await report({ ipv4: '192.0.2.10', ipv6: '2001:db8::10' });
    stub.cloudflare = null;
    await prisma.ddnsJob.updateMany({ data: { nextExecutionAt: null } });

    vi.resetModules(); // drop all in-memory state, as a new process would
    const restarted = await import('@/lib/ddns-engine');
    const results = await restarted.runDueDDNSJobs();
    expect(results.map((r) => r.status)).toEqual(['SUCCESS', 'SUCCESS']);
    expect([await content('a'), await content('aaaa')]).toEqual(['192.0.2.10', '2001:db8::10']);
  });

  it('AG-16: repeating a report adds no history, IP_CHANGE audit entry or notification', async () => {
    await enableNotifications();
    await dualStackJobs();
    await report({ ipv4: '192.0.2.10' });
    const { body } = await report({ ipv4: '192.0.2.10' });

    expect(body).toMatchObject({ success: true, status: 'NO_CHANGE', summary: { unchanged: 1 } });
    expect(await prisma.ipHistory.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'IP_CHANGE' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'AGENT_REPORT' } })).toBe(1);
    expect(await deliveries('AGENT_STATUS_CHANGED')).toHaveLength(1);
  });
});

describe('BUG-02: the agent response reflects DNS results', () => {
  it('AG-12: NO_JOBS is a success with an empty summary', async () => {
    await createAgent();
    const { status, body } = await report({ ipv4: '192.0.2.10' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      status: 'NO_JOBS',
      summary: { total: 0, succeeded: 0, failed: 0, unchanged: 0 },
      jobsExecuted: [],
    });
  });

  it('AG-17: one failed and one updated job is a PARTIAL_SUCCESS, not a success', async () => {
    await dualStackJobs();
    delete stub.records['cf-aaaa'];
    const { status, body } = await report({ ipv4: '192.0.2.10', ipv6: '2001:db8::10' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      success: false,
      ipAccepted: true,
      status: 'PARTIAL_SUCCESS',
      summary: { total: 2, succeeded: 1, failed: 1, unchanged: 0 },
    });
    expect(await agent()).toMatchObject({ lastReportedIPv6: '2001:db8::10' });
  });

  it('reports FAILED when every job failed', async () => {
    await dualStackJobs();
    stub.cloudflare = { status: 403, code: 10000, message: 'Authentication error' };
    const { body } = await report({ ipv4: '192.0.2.10' });
    expect(body).toMatchObject({ success: false, ipAccepted: true, status: 'FAILED', summary: { failed: 1 } });
  });

  it('rejects unknown tokens with ipAccepted: false', async () => {
    await createAgent();
    const res = await report({ ip: '192.0.2.10' }, { Authorization: 'Bearer nope' });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ success: false, ipAccepted: false });
  });
});
