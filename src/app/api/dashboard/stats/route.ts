import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { agentStatus } from '@/lib/agent-status';
import { evaluateHealth, isWorkerAlive } from '@/lib/health';
import { isProviderDown } from '@/lib/notifications/anti-spam';
import pkg from '../../../../../package.json';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {

  const now = new Date();

  // Aggregate stats in parallel
  const [
    zoneCount,
    managedRecordCount,
    healthyRecordCount,
    failedRecordCount,
    lastSuccessfulExecution,
    connectedProviders,
    nextJob,
    recentExecutions,
    recentLogs,
    settings,
    recordCount,
    jobs,
    agentRows,
    missingRecords,
    ipHistory,
    notificationSetting,
    latestDeliveries,
  ] = await Promise.all([
    prisma.dnsZone.count(),
    prisma.dnsRecord.count({ where: { isManaged: true } }),
    prisma.ddnsJob.count({ where: { enabled: true, status: 'SUCCESS' } }),
    prisma.ddnsJob.count({ where: { enabled: true, status: 'FAILED' } }),
    prisma.ddnsExecution.findFirst({
      where: { status: { in: ['SUCCESS', 'NO_CHANGE'] } },
      orderBy: { executedAt: 'desc' },
    }),
    prisma.providerIntegration.findMany({
      select: {
        id: true,
        name: true,
        provider: true,
        status: true,
        statusMessage: true,
        lastVerifiedAt: true,
      },
    }),
    prisma.ddnsJob.findFirst({
      where: { enabled: true, nextExecutionAt: { gt: now } },
      orderBy: { nextExecutionAt: 'asc' },
      select: { nextExecutionAt: true, name: true },
    }),
    prisma.ddnsExecution.findMany({
      take: 24,
      orderBy: { executedAt: 'desc' },
      include: {
        job: {
          select: {
            name: true,
            ipVersion: true,
            record: {
              select: { name: true },
            },
          },
        },
      },
    }),
    prisma.auditLog.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.applicationSettings.findUnique({ where: { id: 'default' } }),
    prisma.dnsRecord.count(),
    prisma.ddnsJob.findMany({
      select: {
        id: true,
        name: true,
        enabled: true,
        status: true,
        lastError: true,
        ipVersion: true,
        sourceMode: true,
        remoteAgentId: true,
        intervalSeconds: true,
        lastExecutionAt: true,
        nextExecutionAt: true,
        record: { select: { id: true, name: true, type: true, content: true, providerId: true } },
      },
      orderBy: { nextExecutionAt: 'asc' },
    }),
    prisma.remoteAgent.findMany({
      select: { id: true, name: true, lastSeenAt: true, lastReportedIPv4: true, lastReportedIPv6: true },
      orderBy: { name: 'asc' },
    }),
    prisma.dnsRecord.findMany({
      where: { reconcileError: { not: null }, isManaged: true },
      select: { id: true, name: true, reconcileError: true, updatedAt: true },
    }),
    // Latest change of the server's own address, per family
    Promise.all(
      ['A', 'AAAA'].map((type) =>
        prisma.ipHistory.findFirst({
          where: { source: 'SERVER_IP', record: { type } },
          orderBy: { changedAt: 'desc' },
          select: { oldIp: true, newIp: true, changedAt: true },
        })
      )
    ),
    prisma.notificationSetting.findUnique({ where: { id: 'default' } }),
    prisma.notificationDelivery.findMany({
      where: { status: 'FAILED', updatedAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
      select: { updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    }),
  ]);

  const isWorkerLive = isWorkerAlive(settings?.workerHeartbeat);

  const agents = agentRows.map((agent) => ({
    ...agent,
    status: agentStatus(
      agent.lastSeenAt,
      jobs.filter((j) => j.enabled && j.remoteAgentId === agent.id).map((j) => j.intervalSeconds)
    ),
  }));
  const down = await Promise.all(connectedProviders.map((p) => isProviderDown(p.provider)));
  // Failures before the last successful delivery are history, not a current problem
  const undelivered = notificationSetting?.enabled
    ? latestDeliveries.filter((d) => d.updatedAt > (notificationSetting.lastDeliveredAt ?? new Date(0)))
    : [];
  const health = evaluateHealth({
    now: now.getTime(),
    heartbeat: settings?.workerHeartbeat ?? null,
    providers: connectedProviders.map((p, i) => ({ ...p, isDown: down[i] })),
    jobs: jobs.map((j) => ({ ...j, recordId: j.record.id, recordName: j.record.name })),
    agents,
    missingRecords: missingRecords.map((r) => ({ ...r, error: r.reconcileError as string })),
    undelivered: { count: undelivered.length, lastAt: undelivered[0]?.updatedAt ?? null },
  });

  // Chart data: executions grouped by hour or chronological
  const activityData = [...recentExecutions].reverse().map((exec) => ({
    time: new Date(exec.executedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    success: exec.status === 'SUCCESS' ? 1 : 0,
    noChange: exec.status === 'NO_CHANGE' ? 1 : 0,
    failed: exec.status === 'FAILED' ? 1 : 0,
    durationMs: exec.durationMs,
  }));

  const cloudflareProvider = connectedProviders.find((p) => p.provider === 'cloudflare');

  return NextResponse.json({
    metrics: {
      totalDomains: zoneCount,
      activeDDNSRecords: managedRecordCount,
      healthyRecords: healthyRecordCount,
      failedRecords: failedRecordCount,
      lastSuccessfulUpdate: lastSuccessfulExecution?.executedAt || null,
      connectedProvidersCount: connectedProviders.filter((p) => p.status === 'CONNECTED').length,
      workerStatus: isWorkerLive ? 'active' : 'idle',
      lastHeartbeat: settings?.workerHeartbeat || null,
      nextScheduledCheck: nextJob?.nextExecutionAt || null,
      cloudflareStatus: cloudflareProvider ? cloudflareProvider.status : 'DISCONNECTED',
      cloudflareLastVerified: cloudflareProvider?.lastVerifiedAt || null,
      totalRecords: recordCount,
      totalJobs: jobs.length,
      activeJobs: jobs.filter((j) => j.enabled).length,
    },
    version: pkg.version,
    dashboardName: settings?.dashboardName ?? 'PulseDNS',
    timezone: settings?.timezone ?? 'UTC',
    health,
    jobs,
    agents,
    serverIpChanges: { IPv4: ipHistory[0], IPv6: ipHistory[1] },
    notifications: {
      enabled: notificationSetting?.enabled ?? false,
      configured: !!notificationSetting?.encryptedWebhookUrl,
      status: notificationSetting?.status ?? 'NOT_CONFIGURED',
    },
    activityData,
    recentActivity: recentLogs,
    connectedProviders: connectedProviders.map((p, i) => ({ ...p, isDown: down[i] })),
  });
}
