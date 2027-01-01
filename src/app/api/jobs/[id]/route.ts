import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { JobConfigError, jobErrorResponse, resolveJobTarget, updateJobSchema } from '@/lib/job-config';
import { publicAgent, publicProvider } from '@/lib/public-select';
import { notificationService } from '@/lib/notifications';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const job = await prisma.ddnsJob.findUnique({
    where: { id },
    include: {
      record: {
        include: {
          zone: true,
          provider: publicProvider,
        },
      },
      remoteAgent: publicAgent,
      executions: {
        take: 50,
        orderBy: { executedAt: 'desc' },
      },
    },
  });

  if (!job) {
    return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
  }

  return NextResponse.json({ job });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const input = updateJobSchema.parse(await req.json().catch(() => null));
    const { enabled, name, intervalSeconds, ...target } = input;

    const { job, currentJob } = await prisma.$transaction(async (tx) => {
      const currentJob = await tx.ddnsJob.findUnique({
        where: { id },
        include: { record: true },
      });
      if (!currentJob) throw new JobConfigError('Job not found.', 404);

      // Validate the job as it will be after the update. The one exception: a job that is already
      // invalid (e.g. its agent was deleted) can still be paused or renamed while paused.
      const isTargetTouched = Object.values(target).some((value) => value !== undefined);
      const willBeEnabled = enabled ?? currentJob.enabled;
      let targetData = {};
      if (isTargetTouched || willBeEnabled) {
        const { record, ...resolved } = await resolveJobTarget(tx, {
          recordId: currentJob.recordId,
          ipVersion: target.ipVersion ?? currentJob.ipVersion,
          sourceMode: target.sourceMode ?? currentJob.sourceMode,
          remoteAgentId:
            target.remoteAgentId === undefined ? currentJob.remoteAgentId : target.remoteAgentId,
        });
        targetData = resolved;
      }

      const job = await tx.ddnsJob.update({
        where: { id },
        data: {
          name,
          enabled,
          intervalSeconds,
          ...targetData,
          // The edit may be the fix: do not wait out a long retry delay
          ...(currentJob.failureCount > 0 && { failureCount: 0, nextExecutionAt: null }),
        },
      });
      return { job, currentJob };
    });

    await logAudit({
      action: 'JOB_UPDATE',
      severity: 'INFO',
      description: `Updated DDNS job "${job.name}" settings.`,
      metadata: { jobId: job.id },
    });

    // If job enabled status changed, dispatch JOB_STATUS_CHANGED notification
    if (typeof enabled === 'boolean' && enabled !== currentJob.enabled) {
      notificationService.dispatch({
        type: 'JOB_STATUS_CHANGED',
        severity: enabled ? 'INFO' : 'WARN',
        title: '⚙️ DDNS Job Status Changed',
        description: `DDNS Job "${job.name}" has been ${enabled ? 'enabled / resumed' : 'paused / disabled'}.`,
        domain: currentJob.record?.name,
        recordId: job.recordId,
        jobId: job.id,
        jobName: job.name,
        metadata: {
          status: enabled ? 'ACTIVE' : 'PAUSED',
        },
        timestamp: new Date(),
      }).catch(() => {});
    }

    return NextResponse.json({ success: true, job });
  } catch (err: any) {
    return jobErrorResponse(err, 'Failed to update job.');
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const job = await prisma.ddnsJob.findUnique({
      where: { id },
    });

    if (!job) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
    }

    await prisma.ddnsJob.delete({
      where: { id },
    });

    await logAudit({
      action: 'JOB_DELETE',
      severity: 'INFO',
      description: `Deleted DDNS job "${job.name}".`,
      metadata: { jobId: id },
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return jobErrorResponse(err, 'Failed to delete job.');
  }
}
