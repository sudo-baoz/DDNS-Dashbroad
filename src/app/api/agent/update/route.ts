import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { hashToken } from '@/lib/crypto';
import { getIpVersion, isSameIp, normalizeIp } from '@/lib/ip-detector';
import { executeDDNSJob, JobExecutionResult } from '@/lib/ddns-engine';
import { logAudit } from '@/lib/audit';
import { notificationService } from '@/lib/notifications';

type ReportedIps = { ipv4?: string; ipv6?: string };

function reject(status: number, error: string) {
  return NextResponse.json({ success: false, ipAccepted: false, error }, { status });
}

/**
 * Read the reported addresses: `ipv4` / `ipv6`, or the legacy single `ip` of either family.
 * Throws a message for the client when any supplied value is unusable.
 */
function parseReportedIps(body: unknown): ReportedIps {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.');
  }
  const { ip, ipv4, ipv6 } = body as Record<string, unknown>;
  const reported: ReportedIps = {};

  for (const [field, value] of Object.entries({ ip, ipv4, ipv6 })) {
    if (value === undefined || value === null || value === '') continue;
    const version = typeof value === 'string' ? getIpVersion(value) : null;
    const expected = field === 'ip' ? version : field === 'ipv4' ? 'IPv4' : 'IPv6';
    if (!version || version !== expected) {
      const wanted = field === 'ip' ? 'IP' : expected;
      throw new Error(`Invalid IP address detected: ${JSON.stringify(value)} is not a valid ${wanted} address.`);
    }
    // Explicit family fields come after `ip`, so they win when both are present
    reported[version === 'IPv4' ? 'ipv4' : 'ipv6'] = normalizeIp(value as string);
  }
  return reported;
}

/** Fall back to the connection's address for clients that could not detect their own. */
function readRequestIp(req: NextRequest): ReportedIps {
  const raw = req.headers.get('x-forwarded-for')?.split(',')[0] || req.headers.get('x-real-ip') || '';
  // Dual-stack sockets present IPv4 clients as ::ffff:a.b.c.d
  const ip = raw.trim().replace(/^::ffff:(?=\d+\.)/i, '');
  const version = getIpVersion(ip);
  if (!version) throw new Error(`Invalid IP address detected: "${ip || 'null'}"`);
  return version === 'IPv4' ? { ipv4: ip } : { ipv6: normalizeIp(ip) };
}

function summarize(results: JobExecutionResult[]) {
  const count = (status: JobExecutionResult['status']) => results.filter((r) => r.status === status).length;
  const summary = {
    total: results.length,
    succeeded: count('SUCCESS'),
    failed: count('FAILED'),
    unchanged: count('NO_CHANGE'),
  };
  let status = 'SUCCESS';
  if (summary.total === 0) status = 'NO_JOBS';
  else if (summary.failed === summary.total) status = 'FAILED';
  else if (summary.failed > 0) status = 'PARTIAL_SUCCESS';
  else if (summary.succeeded === 0) status = 'NO_CHANGE';
  return { status, summary };
}

export async function POST(req: NextRequest) {
  try {
    // 1. Authenticate remote agent token
    const authHeader = req.headers.get('authorization') || '';
    const customHeader = req.headers.get('x-pulsedns-key') || '';

    let token = '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    } else if (customHeader) {
      token = customHeader.trim();
    }

    if (!token) {
      return reject(401, 'Unauthorized. Provide Bearer token or X-PulseDNS-Key header.');
    }

    const tokenHash = hashToken(token);
    const agent = await prisma.remoteAgent.findUnique({
      where: { tokenHash },
    });

    if (!agent) {
      return reject(401, 'Invalid or revoked agent credentials.');
    }

    // 2. Extract reported addresses
    let reported: ReportedIps;
    try {
      const text = await req.text();
      let body: unknown = {};
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new Error('Request body is not valid JSON.');
        }
      }
      reported = parseReportedIps(body);
      if (!reported.ipv4 && !reported.ipv6) reported = readRequestIp(req);
    } catch (err: any) {
      return reject(400, err.message);
    }

    // 3. Store each family independently: only reported columns are written, so concurrent
    // IPv4 and IPv6 reports cannot overwrite each other
    const now = new Date();
    const { ipv4, ipv6 } = reported;
    const reportedIp = (ipv4 ?? ipv6) as string;
    await prisma.remoteAgent.update({
      where: { id: agent.id },
      data: {
        ...(ipv4 && { lastReportedIPv4: ipv4, lastReportedIPv4At: now }),
        ...(ipv6 && { lastReportedIPv6: ipv6, lastReportedIPv6At: now }),
        lastReportedIp: reportedIp,
        lastSeenAt: now,
      },
    });

    const changes = [
      { previous: agent.lastReportedIPv4, current: ipv4 },
      { previous: agent.lastReportedIPv6, current: ipv6 },
    ].filter(({ previous, current }) => current && !(previous && isSameIp(previous, current)));

    // 4. Trigger the active DDNS jobs bound to this agent for the reported families only
    const boundJobs = await prisma.ddnsJob.findMany({
      where: {
        remoteAgentId: agent.id,
        sourceMode: 'REMOTE_AGENT',
        enabled: true,
        ipVersion: { in: [...(ipv4 ? ['IPv4'] : []), ...(ipv6 ? ['IPv6'] : [])] },
      },
      select: { id: true },
    });

    const results: JobExecutionResult[] = [];
    for (const job of boundJobs) {
      results.push(await executeDDNSJob(job.id));
    }
    const { status, summary } = summarize(results);
    const reportedText = [ipv4, ipv6].filter(Boolean).join(' and ');

    await logAudit({
      action: changes.length > 0 ? 'IP_CHANGE' : 'AGENT_REPORT',
      severity: summary.failed > 0 ? 'WARN' : 'INFO',
      description:
        `Remote agent "${agent.name}" reported ${changes.length > 0 ? 'new' : 'unchanged'} IP ${reportedText}. ` +
        `DDNS jobs: ${summary.total} triggered, ${summary.failed} failed.`,
      metadata: { agentId: agent.id, reportedIp, ipv4, ipv6, status, ...summary },
    });

    // Dispatch AGENT_STATUS_CHANGED if an address changed
    if (changes.length > 0) {
      const join = (ips: (string | null | undefined)[]) => ips.filter(Boolean).join(', ') || undefined;
      notificationService.dispatch({
        type: 'AGENT_STATUS_CHANGED',
        severity: 'INFO',
        title: '🟢 Remote Agent Reported New IP',
        description: `Remote agent "${agent.name}" reported an updated IP address.`,
        previousIp: join(changes.map((c) => c.previous)),
        newIp: join(changes.map((c) => c.current)),
        metadata: {
          agentName: agent.name,
          agentId: agent.id,
        },
        timestamp: now,
      }).catch(() => {});
    }

    // HTTP 200 means the report was accepted; `success` and `status` say whether DNS is up to date
    return NextResponse.json({
      success: summary.failed === 0,
      ipAccepted: true,
      status,
      message: `IP ${reportedText} recorded from agent "${agent.name}".`,
      reportedIp,
      reported: { ipv4: ipv4 ?? null, ipv6: ipv6 ?? null },
      summary,
      jobsExecuted: results,
    });
  } catch (err: any) {
    return reject(500, err.message || 'Failed to process remote agent update.');
  }
}
