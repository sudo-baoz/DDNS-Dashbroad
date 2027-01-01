import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { decryptText } from '@/lib/crypto';
import { missingRecordError } from '@/lib/provider-sync';
import { getProviderAdapter } from '@/lib/providers/factory';
import { ProviderApiError } from '@/lib/providers/types';
import { logAudit } from '@/lib/audit';

const bodySchema = z.object({ ids: z.array(z.string().min(1)).min(1).max(200) });

/** Re-read records from the provider. Reports every record separately, because some may fail. */
export async function POST(req: NextRequest) {
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: 'Provide between 1 and 200 record IDs.' }, { status: 400 });
  }

  const records = await prisma.dnsRecord.findMany({
    where: { id: { in: body.data.ids } },
    include: { zone: true, provider: true },
  });

  const results: { id: string; name: string; ok: boolean; error?: string }[] = body.data.ids
    .filter((id) => !records.some((r) => r.id === id))
    .map((id) => ({ id, name: id, ok: false, error: 'Record not found.' }));

  for (const record of records) {
    try {
      const { provider } = record;
      const remote = await getProviderAdapter(provider.provider).getRecord(
        JSON.parse(decryptText(provider.encryptedCredentials, provider.iv, provider.tag)),
        record.zone.zoneIdentifier,
        record.recordIdentifier
      );
      await prisma.dnsRecord.update({
        where: { id: record.id },
        data: {
          name: remote.name,
          content: remote.content,
          proxied: remote.proxied ?? record.proxied,
          ttl: remote.ttl ?? record.ttl,
          reconcileError: null,
        },
      });
      results.push({ id: record.id, name: record.name, ok: true });
    } catch (err: any) {
      if (err instanceof ProviderApiError && err.status === 404 && !record.reconcileError) {
        await prisma.dnsRecord.update({
          where: { id: record.id },
          data: { reconcileError: missingRecordError(record, err.message), nextReconcileAt: null },
        });
      }
      results.push({ id: record.id, name: record.name, ok: false, error: err.message || 'Refresh failed.' });
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  await logAudit({
    action: 'ZONE_SYNC',
    severity: failed ? 'WARN' : 'INFO',
    description: `Refreshed ${results.length - failed} of ${results.length} selected DNS records from the provider.`,
  });
  return NextResponse.json({ success: failed === 0, results });
}
