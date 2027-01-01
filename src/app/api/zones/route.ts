import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { decryptText } from '@/lib/crypto';
import { syncProvider } from '@/lib/provider-sync';
import { logAudit } from '@/lib/audit';
import { sanitizeLogMessage } from '@/lib/notifications';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const search = url.searchParams.get('search') || '';

  const zones = await prisma.dnsZone.findMany({
    where: search
      ? {
          name: {
            contains: search,
          },
        }
      : undefined,
    include: {
      provider: {
        select: {
          id: true,
          name: true,
          provider: true,
          status: true,
        },
      },
      _count: {
        select: {
          records: true,
        },
      },
      records: {
        select: { isManaged: true, reconcileError: true, jobs: { select: { enabled: true, status: true } } },
      },
    },
    orderBy: { name: 'asc' },
  });

  return NextResponse.json({
    zones: zones.map(({ records, ...zone }) => {
      const jobs = records.flatMap((r) => r.jobs).filter((j) => j.enabled);
      return {
        ...zone,
        managedRecords: records.filter((r) => r.isManaged).length,
        activeJobs: jobs.length,
        issues: records.filter((r) => r.reconcileError || r.jobs.some((j) => j.enabled && j.status === 'FAILED')).length,
        lastSyncedAt: zone.updatedAt, // zones are only ever written by a sync
      };
    }),
  });
}

export async function POST(req: NextRequest) {

  try {
    const providers = await prisma.providerIntegration.findMany();
    const failures: string[] = [];

    let totalSyncedZones = 0;
    let totalSyncedRecords = 0;

    for (const provider of providers) {
      try {
        const credentials = JSON.parse(
          decryptText(provider.encryptedCredentials, provider.iv, provider.tag)
        );
        const result = await syncProvider(provider, credentials);
        totalSyncedZones += result.zoneCount;
        totalSyncedRecords += result.recordCount;
        failures.push(...result.failures.map((f) => `${provider.name}: ${f}`));
      } catch (pErr: any) {
        failures.push(`${provider.name}: ${sanitizeLogMessage(pErr.message || 'Unknown error')}`);
      }
    }

    await logAudit({
      action: 'ZONE_SYNC',
      severity: failures.length ? 'WARN' : 'INFO',
      description:
        `Manual zone sync completed: ${totalSyncedZones} zones and ${totalSyncedRecords} records synchronized.` +
        (failures.length ? ` Failed: ${failures.join('; ')}` : ''),
    });

    if (failures.length) {
      return NextResponse.json({ error: `Could not sync ${failures.join('; ')}` }, { status: 502 });
    }

    return NextResponse.json({
      success: true,
      message: `Synchronized ${totalSyncedZones} zones and ${totalSyncedRecords} records.`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to sync zones.' },
      { status: 500 }
    );
  }
}
