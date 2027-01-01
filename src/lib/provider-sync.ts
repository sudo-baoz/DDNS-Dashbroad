import type { DnsRecord, DnsZone } from '@prisma/client';
import { sanitizeLogMessage } from './notifications';
import prisma from './prisma';
import { getProviderAdapter } from './providers/factory';

export function missingRecordError(record: Pick<DnsRecord, 'name'>, reason: string): string {
  return `DNS record ${record.name} no longer exists at the provider (${reason}). It is not recreated automatically.`;
}

/**
 * Copy the zones and their A and AAAA records from the provider. A zone that cannot be read is
 * reported in `failures` and does not stop the others.
 */
export async function syncProvider(provider: { id: string; provider: string }, credentials: Record<string, any>) {
  const adapter = getProviderAdapter(provider.provider);
  const zones = await adapter.listZones(credentials);
  const failures: string[] = [];
  let recordCount = 0;

  for (const z of zones) {
    const zoneData = { name: z.name, status: z.status, paused: z.paused };
    const zoneId = `${provider.id}_${z.id}`;
    const zone = await prisma.dnsZone.upsert({
      where: { id: zoneId },
      update: zoneData,
      create: { ...zoneData, id: zoneId, providerId: provider.id, zoneIdentifier: z.id },
    });
    try {
      recordCount += await syncRecords(zone, () => adapter.listRecords(credentials, z.id));
    } catch (err: any) {
      failures.push(`${z.name}: ${sanitizeLogMessage(err.message || 'Unknown error')}`);
    }
  }
  return { zoneCount: zones.length, recordCount, failures };
}

async function syncRecords(
  zone: DnsZone,
  listRecords: () => ReturnType<ReturnType<typeof getProviderAdapter>['listRecords']>
): Promise<number> {
  const startedAt = new Date();
  // Rejects unless every page was read, so a partial list never marks records as missing
  const remote = (await listRecords()).filter((r) => r.type === 'A' || r.type === 'AAAA');

  // In one transaction: SQLite writes block the process, and each separate one waits for the disk
  await prisma.$transaction(
    remote.map((r) => {
      const data = { name: r.name, type: r.type, content: r.content, proxied: !!r.proxied, ttl: r.ttl || 1 };
      const id = `${zone.id}_${r.id}`;
      return prisma.dnsRecord.upsert({
        where: { id },
        update: { ...data, reconcileError: null },
        create: { ...data, id, providerId: zone.providerId, zoneId: zone.id, recordIdentifier: r.id, isManaged: false },
      });
    })
  );

  const found = new Set(remote.map((r) => r.id));
  const known = await prisma.dnsRecord.findMany({
    // A record created while the list was being read is not in it
    where: { zoneId: zone.id, reconcileError: null, createdAt: { lt: startedAt } },
  });
  const missing = known.filter((record) => !found.has(record.recordIdentifier));
  await prisma.$transaction(
    missing.map((record) =>
      prisma.dnsRecord.update({
        where: { id: record.id },
        // Due now: the next run of its job asks the provider again and sends the alert
        data: { reconcileError: missingRecordError(record, 'not in the list of the zone'), nextReconcileAt: null },
      })
    )
  );
  return remote.length;
}
