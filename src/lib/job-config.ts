import type { Prisma } from '@prisma/client';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { IpVersion } from './ip-detector';

const MIN_INTERVAL_SECONDS = 30;
const MAX_INTERVAL_SECONDS = 30 * 24 * 60 * 60;

/** The only IP family a record type can hold, or null for types DDNS cannot manage. */
export function ipVersionForRecordType(type: string): IpVersion | null {
  if (type === 'A') return 'IPv4';
  if (type === 'AAAA') return 'IPv6';
  return null;
}

const name = z.string('Job name must be text.').trim().min(1, 'Job name is required.');
const ipVersion = z.enum(['IPv4', 'IPv6'], 'IP version must be IPv4 or IPv6.');
const sourceMode = z.enum(['SERVER_IP', 'REMOTE_AGENT'], 'Source mode must be SERVER_IP or REMOTE_AGENT.');
const remoteAgentId = z.string('Remote agent ID must be text.').nullish();
const enabled = z.boolean('Enabled must be true or false.');
const intervalSeconds = z
  .number('Interval must be a whole number of seconds.')
  .int('Interval must be a whole number of seconds.')
  .positive('Interval must be greater than zero.')
  .max(MAX_INTERVAL_SECONDS, 'Interval cannot exceed 30 days.')
  .transform((seconds) => Math.max(MIN_INTERVAL_SECONDS, seconds));

const bodyError = 'Request body must be a JSON object.';

export const createJobSchema = z.object(
  {
    name,
    recordId: z.string('Target DNS record is required.').min(1, 'Target DNS record is required.'),
    ipVersion: ipVersion.optional(),
    sourceMode: sourceMode.default('SERVER_IP'),
    remoteAgentId,
    intervalSeconds: intervalSeconds.default(300),
    enabled: enabled.default(true),
  },
  bodyError
);

export const updateJobSchema = z.object(
  {
    name: name.optional(),
    ipVersion: ipVersion.optional(),
    sourceMode: sourceMode.optional(),
    remoteAgentId,
    intervalSeconds: intervalSeconds.optional(),
    enabled: enabled.optional(),
  },
  bodyError
);

export class JobConfigError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
  }
}

/**
 * Validate the final record / IP version / source combination of a job inside the caller's
 * transaction, and return the values to store.
 */
export async function resolveJobTarget(
  tx: Prisma.TransactionClient,
  config: { recordId: string; ipVersion?: string; sourceMode: string; remoteAgentId?: string | null }
) {
  const record = await tx.dnsRecord.findUnique({ where: { id: config.recordId } });
  if (!record) throw new JobConfigError('Target DNS record not found.', 404);

  const requiredVersion = ipVersionForRecordType(record.type);
  if (!requiredVersion) {
    throw new JobConfigError(`${record.type} records cannot be used for DDNS. Choose an A or AAAA record.`);
  }
  if (config.ipVersion && config.ipVersion !== requiredVersion) {
    throw new JobConfigError(
      `${record.name} is an ${record.type} record and only accepts ${requiredVersion}, not ${config.ipVersion}.`
    );
  }

  let agentId: string | null = null;
  if (config.sourceMode === 'REMOTE_AGENT') {
    if (!config.remoteAgentId) throw new JobConfigError('Select a remote agent for this job.');
    const agent = await tx.remoteAgent.findUnique({ where: { id: config.remoteAgentId } });
    if (!agent) throw new JobConfigError('The selected remote agent does not exist.');
    agentId = agent.id;
  }

  return { record, ipVersion: requiredVersion, sourceMode: config.sourceMode, remoteAgentId: agentId };
}

/** Map errors from the job routes to a response: 4xx for bad input, 500 for anything unexpected. */
export function jobErrorResponse(err: any, fallback: string): NextResponse {
  if (err instanceof z.ZodError) {
    return NextResponse.json({ error: err.issues.map((i) => i.message).join(' ') }, { status: 400 });
  }
  if (err instanceof JobConfigError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err?.code === 'P2025') {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
  }
  return NextResponse.json({ error: err?.message || fallback }, { status: 500 });
}
