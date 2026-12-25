import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { createJobSchema, jobErrorResponse, resolveJobTarget } from '@/lib/job-config';

export async function GET(req: NextRequest) {
  const jobs = await prisma.ddnsJob.findMany({
    include: {
      record: {
        include: {
          zone: true,
          provider: true,
        },
      },
      remoteAgent: {
        select: {
          id: true,
          name: true,
          lastReportedIPv4: true,
          lastReportedIPv6: true,
          lastSeenAt: true,
        },
      },
      executions: {
        take: 5,
        orderBy: { executedAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return NextResponse.json({ jobs });
}

export async function POST(req: NextRequest) {

  try {
    const input = createJobSchema.parse(await req.json().catch(() => null));

    const { job, record } = await prisma.$transaction(async (tx) => {
      const { record, ...target } = await resolveJobTarget(tx, input);
      const job = await tx.ddnsJob.create({
        data: {
          ...target,
          name: input.name,
          recordId: record.id,
          intervalSeconds: input.intervalSeconds,
          enabled: input.enabled,
          nextExecutionAt: new Date(), // run promptly
        },
      });
      await tx.dnsRecord.update({ where: { id: record.id }, data: { isManaged: true } });
      const created = await tx.ddnsJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { record: true, remoteAgent: true },
      });
      return { job: created, record };
    });

    await logAudit({
      action: 'JOB_CREATE',
      severity: 'SUCCESS',
      description: `Created DDNS update job "${job.name}" for ${record.name} (${job.ipVersion}, ${job.intervalSeconds}s interval).`,
      metadata: { jobId: job.id, recordName: record.name },
    });

    return NextResponse.json({ success: true, job });
  } catch (err: any) {
    return jobErrorResponse(err, 'Failed to create DDNS job.');
  }
}
