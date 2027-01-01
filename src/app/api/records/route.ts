import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { decryptText } from '@/lib/crypto';
import { getProviderAdapter } from '@/lib/providers/factory';
import { publicProvider } from '@/lib/public-select';
import { logAudit } from '@/lib/audit';
import { getIpVersion } from '@/lib/ip-detector';
import { ipVersionForRecordType } from '@/lib/job-config';

export const dynamic = 'force-dynamic';

/** Message for the client when an address does not fit the record type, or null when it does. */
function contentError(type: string, content: unknown): string | null {
  const required = ipVersionForRecordType(type);
  if (!required) return 'Record type must be A or AAAA.';
  if (typeof content === 'string' && getIpVersion(content) === required) return null;
  return `${type} records need a valid ${required} address.`;
}

const ttl = z
  .number('TTL must be a whole number of seconds.')
  .int('TTL must be a whole number of seconds.')
  .refine((s) => s === 1 || (s >= 30 && s <= 86400), 'TTL must be 1 (automatic) or between 30 and 86400 seconds.');
const proxied = z.boolean('Proxied must be true or false.');
const isManaged = z.boolean('Managed must be true or false.');
const content = z.string('The address must be text.').trim().min(1, 'An address is required.');
const bodyError = 'Request body must be a JSON object.';

const createSchema = z.object(
  {
    zoneId: z.string('Zone is required.').min(1, 'Zone is required.'),
    name: z
      .string('Record name is required.')
      .trim()
      .min(1, 'Record name is required.')
      .max(253, 'Record name is too long.')
      .regex(/^\S+$/, 'Record name cannot contain spaces.'),
    type: z.string('Record type must be A or AAAA.').toUpperCase().pipe(z.enum(['A', 'AAAA'], 'Record type must be A or AAAA.')),
    content,
    proxied: proxied.default(false),
    ttl: ttl.default(1),
    isManaged: isManaged.default(true),
  },
  bodyError
);

const updateSchema = z.object(
  {
    id: z.string('Record ID is required.').min(1, 'Record ID is required.'),
    content: content.optional(),
    proxied: proxied.optional(),
    ttl: ttl.optional(),
    isManaged: isManaged.optional(),
  },
  bodyError
);

const invalidBody = (error: z.ZodError) =>
  NextResponse.json({ error: error.issues.map((i) => i.message).join(' ') }, { status: 400 });

export async function GET(req: NextRequest) {

  const url = new URL(req.url);
  const search = url.searchParams.get('search') || '';
  const zoneId = url.searchParams.get('zoneId');
  const type = url.searchParams.get('type');
  const isManagedParam = url.searchParams.get('isManaged');

  const where: any = {};
  if (search) {
    where.name = { contains: search };
  }
  if (zoneId) {
    where.zoneId = zoneId;
  }
  if (type) {
    where.type = type.toUpperCase();
  }
  if (isManagedParam !== null && isManagedParam !== undefined) {
    where.isManaged = isManagedParam === 'true';
  }

  const records = await prisma.dnsRecord.findMany({
    where,
    include: {
      zone: {
        select: {
          id: true,
          name: true,
          zoneIdentifier: true,
        },
      },
      provider: {
        select: {
          id: true,
          name: true,
          provider: true,
          status: true,
        },
      },
      jobs: {
        select: {
          id: true,
          name: true,
          enabled: true,
          status: true,
          intervalSeconds: true,
          lastExecutionAt: true,
          nextExecutionAt: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  return NextResponse.json({ records });
}

export async function POST(req: NextRequest) {

  try {
    const parsed = createSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return invalidBody(parsed.error);
    const { zoneId, name, type, content, proxied, ttl, isManaged } = parsed.data;

    const invalid = contentError(type, content);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    const zone = await prisma.dnsZone.findUnique({
      where: { id: zoneId },
      include: { provider: true },
    });

    if (!zone) {
      return NextResponse.json({ error: 'DNS Zone not found.' }, { status: 404 });
    }

    const credentials = JSON.parse(
      decryptText(zone.provider.encryptedCredentials, zone.provider.iv, zone.provider.tag)
    );
    const adapter = getProviderAdapter(zone.provider.provider);

    // Create record on Cloudflare
    const createdRecord = await adapter.createRecord(credentials, zone.zoneIdentifier, {
      name,
      type,
      content,
      proxied,
      ttl,
    });

    // Save to database
    const record = await prisma.dnsRecord.create({
      data: {
        id: `${zone.id}_${createdRecord.id}`,
        providerId: zone.provider.id,
        zoneId: zone.id,
        recordIdentifier: createdRecord.id,
        name: createdRecord.name,
        type: createdRecord.type,
        content: createdRecord.content,
        proxied: !!createdRecord.proxied,
        ttl: createdRecord.ttl || 1,
        isManaged,
        lastDetectedIp: content,
      },
      include: {
        zone: true,
        provider: publicProvider,
      },
    });

    await logAudit({
      action: 'RECORD_CREATE',
      severity: 'SUCCESS',
      description: `Created DNS record "${record.name}" (${record.type}) -> ${record.content} on Cloudflare.`,
      metadata: { recordId: record.id, name: record.name, type: record.type },
    });

    return NextResponse.json({ success: true, record });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to create DNS record.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {

  try {
    const parsed = updateSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return invalidBody(parsed.error);
    const { id, ...updateData } = parsed.data;
    const { proxied, ttl, content } = updateData;

    const record = await prisma.dnsRecord.findUnique({
      where: { id },
      include: { zone: true, provider: true },
    });

    if (!record) {
      return NextResponse.json({ error: 'DNS record not found.' }, { status: 404 });
    }

    const invalid = content ? contentError(record.type, content) : null;
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    // If updating remote DNS properties (content, proxied, ttl), sync with Cloudflare
    if (content !== undefined || proxied !== undefined || ttl !== undefined) {
      const credentials = JSON.parse(
        decryptText(record.provider.encryptedCredentials, record.provider.iv, record.provider.tag)
      );
      const adapter = getProviderAdapter(record.provider.provider);

      await adapter.updateRecord(
        credentials,
        record.zone.zoneIdentifier,
        record.recordIdentifier,
        {
          content: content ?? record.content,
          proxied: proxied ?? record.proxied,
          ttl: ttl ?? record.ttl,
        }
      );
    }

    const updated = await prisma.dnsRecord.update({
      where: { id },
      data: updateData,
    });

    await logAudit({
      action: 'RECORD_UPDATE',
      severity: 'INFO',
      description: `Updated record "${record.name}" settings (managed: ${updated.isManaged}).`,
      metadata: { recordId: id },
    });

    return NextResponse.json({ success: true, record: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to update DNS record.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {

  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('id');
    const deleteFromProvider = url.searchParams.get('deleteFromProvider') === 'true';

    if (!id) {
      return NextResponse.json({ error: 'Record ID required.' }, { status: 400 });
    }

    const record = await prisma.dnsRecord.findUnique({
      where: { id },
      include: { zone: true, provider: true },
    });

    if (!record) {
      return NextResponse.json({ error: 'Record not found.' }, { status: 404 });
    }

    if (deleteFromProvider) {
      const credentials = JSON.parse(
        decryptText(record.provider.encryptedCredentials, record.provider.iv, record.provider.tag)
      );
      const adapter = getProviderAdapter(record.provider.provider);
      if (adapter.deleteRecord) {
        await adapter.deleteRecord(credentials, record.zone.zoneIdentifier, record.recordIdentifier);
      }
    }

    // Delete record from database
    await prisma.dnsRecord.delete({
      where: { id },
    });

    await logAudit({
      action: 'RECORD_UPDATE',
      severity: 'INFO',
      description: `Removed record "${record.name}" from PulseDNS management${deleteFromProvider ? ' and deleted from Cloudflare' : ''}.`,
      metadata: { recordId: id, name: record.name, deleteFromProvider },
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to delete record.' },
      { status: 500 }
    );
  }
}
