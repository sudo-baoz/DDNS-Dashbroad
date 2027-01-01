import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { CloudflareAdapter } from '@/lib/providers/cloudflare';
import { encryptText } from '@/lib/crypto';
import { logAudit } from '@/lib/audit';
import { syncProvider } from '@/lib/provider-sync';

export async function POST(req: NextRequest) {

  try {
    const body = await req.json();
    const { apiToken, name = 'Cloudflare Account', replace } = body;

    if (!apiToken || typeof apiToken !== 'string' || apiToken.trim().length === 0) {
      return NextResponse.json(
        { error: 'Cloudflare API Token is required.' },
        { status: 400 }
      );
    }

    const existing = await prisma.providerIntegration.findFirst({ where: { provider: 'cloudflare' } });
    if (existing && replace !== true) {
      return NextResponse.json(
        {
          error: `The Cloudflare account "${existing.name}" is already connected. Confirm that this token replaces its token.`,
          code: 'PROVIDER_EXISTS',
        },
        { status: 409 }
      );
    }

    const credentials = { apiToken: apiToken.trim() };
    const testResult = await new CloudflareAdapter().testConnection(credentials);

    if (!testResult.success) {
      return NextResponse.json(
        { error: testResult.message },
        { status: 400 }
      );
    }

    // Encrypt credentials at rest
    const { encrypted, iv, tag } = encryptText(JSON.stringify(credentials));
    const data = {
      name: name.trim(),
      encryptedCredentials: encrypted,
      iv,
      tag,
      status: 'CONNECTED',
      statusMessage: testResult.message,
      lastVerifiedAt: new Date(),
    };
    const provider = existing
      ? await prisma.providerIntegration.update({ where: { id: existing.id }, data })
      : await prisma.providerIntegration.create({ data: { ...data, provider: 'cloudflare' } });
    // The new token may be the fix: do not wait out long retry delays
    await prisma.ddnsJob.updateMany({
      where: { record: { providerId: provider.id }, failureCount: { gt: 0 } },
      data: { failureCount: 0, nextExecutionAt: null },
    });

    // Automatically sync zones and DNS records
    const { zoneCount, recordCount, failures } = await syncProvider(provider, credentials);

    await logAudit({
      action: 'PROVIDER_CONNECT',
      severity: failures.length ? 'WARN' : 'SUCCESS',
      description:
        `${existing ? 'Replaced the token of' : 'Successfully connected'} Cloudflare account with ${zoneCount} zones and ${recordCount} records.` +
        (failures.length ? ` Could not read ${failures.join('; ')}` : ''),
      metadata: {
        providerId: provider.id,
        zoneCount,
        recordCount,
      },
    });

    return NextResponse.json({
      success: true,
      message: testResult.message,
      provider: {
        id: provider.id,
        name: provider.name,
        provider: provider.provider,
        status: provider.status,
        lastVerifiedAt: provider.lastVerifiedAt,
      },
      zoneCount,
      recordCount,
      failures,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to verify Cloudflare token.' },
      { status: 500 }
    );
  }
}
