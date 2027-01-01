import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { isWorkerAlive } from '@/lib/health';
import { isPrivateIp } from '@/lib/ip-ranges';
import pkg from '../../../../package.json';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const [settings, zoneCount, recordCount, jobCount, executionCount] = await Promise.all([
    prisma.applicationSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    }),
    prisma.dnsZone.count(),
    prisma.dnsRecord.count(),
    prisma.ddnsJob.count(),
    prisma.ddnsExecution.count(),
  ]);

  const isWorkerLive = isWorkerAlive(settings.workerHeartbeat);

  return NextResponse.json({
    settings,
    system: {
      version: pkg.version,
      nodeVersion: process.version,
      platform: process.platform,
      workerStatus: isWorkerLive ? 'active' : 'idle',
      lastHeartbeat: settings.workerHeartbeat,
      database: 'connected',
      stats: {
        zones: zoneCount,
        records: recordCount,
        jobs: jobCount,
        executions: executionCount,
      },
    },
  });
}

const isTimezone = (value: string) => {
  try {
    return !!new Intl.DateTimeFormat('en-US', { timeZone: value });
  } catch {
    return false;
  }
};
const isLocalHost = (host: string) => host === 'localhost' || isPrivateIp(host.replace(/^\[|\]$/g, ''));
const mirrorList = (family: string) =>
  z.string().refine(
    (value) => {
      const urls = value.split(',').map((u) => u.trim()).filter(Boolean);
      return urls.length > 0 && urls.every((u) => /^https?:\/\//i.test(u) && URL.canParse(u));
    },
    { message: `${family} mirrors must be a comma-separated list of http(s) URLs.`, abort: true }
  ).refine(
    // Names are checked when they are used, because what they resolve to can change
    (value) => value.split(',').map((u) => u.trim()).filter(Boolean).every((u) => !isLocalHost(new URL(u).hostname)),
    `${family} mirrors cannot be addresses on a private network.`
  );
const seconds = (label: string, max: number) =>
  z.coerce.number(`${label} must be a number.`).int(`${label} must be a whole number.`).max(max, `${label} cannot exceed ${max} seconds.`);

// Too-small numbers are raised to the minimum below, as before
const patchSchema = z.object({
  dashboardName: z.string().trim().min(1, 'Dashboard name is required.').max(60, 'Dashboard name is too long.').optional(),
  timezone: z.string().trim().refine(isTimezone, 'Unknown timezone.').optional(),
  defaultTheme: z.string().optional(),
  defaultInterval: seconds('Default interval', 2592000).optional(),
  ipv4SourceUrls: mirrorList('IPv4').optional(),
  ipv6SourceUrls: mirrorList('IPv6').optional(),
  requestTimeoutSec: seconds('Request timeout', 60).optional(),
  maxRetries: z.coerce.number().int().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const parsed = patchSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join(' ') }, { status: 400 });
    }
    const {
      dashboardName,
      timezone,
      defaultTheme,
      defaultInterval,
      ipv4SourceUrls,
      ipv6SourceUrls,
      requestTimeoutSec,
      maxRetries,
    } = parsed.data;

    const updateData: any = {};
    if (dashboardName !== undefined) updateData.dashboardName = dashboardName.trim();
    if (timezone !== undefined) updateData.timezone = timezone.trim();
    if (defaultTheme !== undefined) updateData.defaultTheme = defaultTheme;
    if (defaultInterval !== undefined) updateData.defaultInterval = Math.max(30, defaultInterval);
    if (ipv4SourceUrls !== undefined) updateData.ipv4SourceUrls = ipv4SourceUrls.trim();
    if (ipv6SourceUrls !== undefined) updateData.ipv6SourceUrls = ipv6SourceUrls.trim();
    if (requestTimeoutSec !== undefined) updateData.requestTimeoutSec = Math.max(2, requestTimeoutSec);
    if (maxRetries !== undefined) updateData.maxRetries = Math.max(1, maxRetries);

    const updated = await prisma.applicationSettings.upsert({
      where: { id: 'default' },
      update: updateData,
      create: { id: 'default', ...updateData },
    });

    await logAudit({
      action: 'SETTINGS_UPDATE',
      severity: 'INFO',
      description: 'Application settings updated.',
    });

    return NextResponse.json({ success: true, settings: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to update settings.' },
      { status: 500 }
    );
  }
}
