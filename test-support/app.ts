import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, MockInstance, vi } from 'vitest';
import { encryptText, hashToken } from '../src/lib/crypto';
import { notificationService } from '../src/lib/notifications';
import prisma from '../src/lib/prisma';
import { createStubServices, ZONE } from './stub-services.cjs';
import './reroute-fetch.cjs';

export const AGENT_TOKEN = 'pulse_test_token';
export const WEBHOOK_URL =
  'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789-_ABCD';

const services = createStubServices();
export const stub = services.state as Record<string, any>;

let dispatchSpy: MockInstance<typeof notificationService.dispatch>;

/** Start the stub services for a test file and give every test an empty database. */
export function setupApp() {
  beforeAll(async () => {
    process.env.STUB_URL = await services.listen();
  });
  afterAll(() => services.close());

  beforeEach(async () => {
    services.reset();
    dispatchSpy = vi.spyOn(notificationService, 'dispatch');
    await prisma.providerIntegration.deleteMany(); // cascades to zones, records, jobs, executions, history
    await prisma.remoteAgent.deleteMany();
    await prisma.auditLog.deleteMany();
    await prisma.notificationDelivery.deleteMany();
    await prisma.notificationState.deleteMany();
    await prisma.notificationSetting.deleteMany();
    await prisma.providerIntegration.create({
      data: {
        id: 'provider-1',
        provider: 'cloudflare',
        name: 'Test',
        ...credentials(),
      },
    });
    await prisma.dnsZone.create({
      data: { id: 'z1', providerId: 'provider-1', zoneIdentifier: ZONE.id, name: ZONE.name },
    });
  });
  afterEach(async () => {
    await settleNotifications();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}

function credentials() {
  const { encrypted, iv, tag } = encryptText(JSON.stringify({ apiToken: 'cf-test-token' }));
  return { encryptedCredentials: encrypted, iv, tag };
}

/** The app dispatches notifications without awaiting them; wait until all of them are processed. */
export async function settleNotifications() {
  let seen = -1;
  while (seen !== dispatchSpy.mock.results.length) {
    seen = dispatchSpy.mock.results.length;
    await Promise.all(dispatchSpy.mock.results.map((r) => r.value));
  }
}

export async function deliveries(eventType?: string) {
  await settleNotifications();
  return prisma.notificationDelivery.findMany({ where: { eventType }, orderBy: { createdAt: 'asc' } });
}

export async function enableNotifications(overrides: Record<string, unknown> = {}) {
  await notificationService.updateSettings({
    enabled: true,
    webhookUrl: WEBHOOK_URL,
    cooldownSeconds: 0,
    ...overrides,
  });
}

/** Create a DNS record in the database and, with the same content, at the provider. */
export async function createRecord(
  id: string,
  overrides: Partial<{
    type: string;
    content: string;
    isManaged: boolean;
    lastDetectedIp: string | null;
    nextReconcileAt: Date | null;
    proxied: boolean;
    ttl: number;
  }> = {}
) {
  const type = overrides.type ?? 'A';
  const content = overrides.content ?? (type === 'AAAA' ? '2001:db8::1' : '192.0.2.1');
  const record = await prisma.dnsRecord.create({
    data: {
      id,
      providerId: 'provider-1',
      zoneId: 'z1',
      recordIdentifier: `cf-${id}`,
      name: `${id}.example.com`,
      isManaged: true,
      lastDetectedIp: content,
      nextReconcileAt: new Date(Date.now() + 60 * 60 * 1000),
      ...overrides,
      type,
      content,
    },
  });
  stub.records[`cf-${id}`] = {
    id: `cf-${id}`,
    zone_id: ZONE.id,
    name: record.name,
    type,
    content,
    proxied: record.proxied,
    ttl: record.ttl,
  };
  return record;
}

export async function createJob(
  recordId: string,
  overrides: Partial<{
    ipVersion: string;
    sourceMode: string;
    remoteAgentId: string;
    enabled: boolean;
    intervalSeconds: number;
  }> = {}
) {
  return prisma.ddnsJob.create({ data: { name: `${recordId} job`, recordId, ...overrides } });
}

export async function createAgent(data: { lastReportedIPv4?: string; lastReportedIPv6?: string } = {}) {
  return prisma.remoteAgent.create({
    data: { id: 'agent-1', name: 'home', tokenHash: hashToken(AGENT_TOKEN), ...data },
  });
}

/** Requests the app sent to Cloudflare since the test started. */
export function providerCalls(method?: string) {
  return (stub.requests as any[]).filter(
    (r) => r.service === 'cloudflare' && (!method || r.method === method)
  );
}

export function jsonRequest(method: string, path: string, body?: unknown, headers = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
