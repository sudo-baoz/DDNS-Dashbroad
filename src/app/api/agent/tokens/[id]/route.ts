import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { agentStatus } from '@/lib/agent-status';

export const dynamic = 'force-dynamic';

/** One agent with its jobs, the address changes it caused and its log entries. Never returns the token hash. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await prisma.remoteAgent.findUnique({
    where: { id },
    include: { jobs: { include: { record: { select: { id: true, name: true, type: true, content: true } } } } },
  });
  if (!found) return NextResponse.json({ error: 'Agent not found.' }, { status: 404 });
  const { tokenHash: _secret, ...agent } = found;

  const [history, logs] = await Promise.all([
    prisma.ipHistory.findMany({
      where: { source: 'REMOTE_AGENT', recordId: { in: agent.jobs.map((j) => j.recordId) } },
      include: { record: { select: { id: true, name: true, type: true } } },
      orderBy: { changedAt: 'desc' },
      take: 20,
    }),
    prisma.auditLog.findMany({
      where: { metadata: { contains: `"${agent.id}"` } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  const status = agentStatus(agent.lastSeenAt, agent.jobs.filter((j) => j.enabled).map((j) => j.intervalSeconds));
  return NextResponse.json({ agent: { ...agent, status }, history, logs });
}
