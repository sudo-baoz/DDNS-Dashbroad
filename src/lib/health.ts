import type { AgentStatus } from './agent-status';

export type HealthStatus =
  | 'OPERATIONAL'
  | 'DEGRADED'
  | 'PARTIAL_OUTAGE'
  | 'OFFLINE'
  | 'SETUP_REQUIRED'
  | 'UNKNOWN';

export interface HealthIssue {
  id: string;
  severity: 'critical' | 'warning';
  title: string;
  description: string;
  at: Date | string | null;
  resource?: string;
  href: string;
  action: string;
}

export interface HealthInput {
  now: number;
  heartbeat: Date | null;
  providers: { id: string; name: string; status: string; statusMessage: string | null; lastVerifiedAt: Date | null; isDown: boolean }[];
  jobs: {
    id: string;
    name: string;
    enabled: boolean;
    status: string;
    lastError: string | null;
    lastExecutionAt: Date | null;
    recordId: string;
    recordName: string;
    remoteAgentId: string | null;
  }[];
  agents: { id: string; name: string; status: AgentStatus; lastSeenAt: Date | null }[];
  missingRecords: { id: string; name: string; error: string; updatedAt: Date }[];
  undelivered: { count: number; lastAt: Date | null };
}

export const HEARTBEAT_TIMEOUT_MS = 45_000;

export function isWorkerAlive(heartbeat: Date | null | undefined, now = Date.now()): boolean {
  return !!heartbeat && now - heartbeat.getTime() < HEARTBEAT_TIMEOUT_MS;
}

/** Everything that needs attention, one issue per cause, most severe first. */
export function findIssues(input: HealthInput): HealthIssue[] {
  const issues: HealthIssue[] = [];

  if (input.heartbeat && !isWorkerAlive(input.heartbeat, input.now)) {
    issues.push({
      id: 'worker',
      severity: 'critical',
      title: 'Scheduler is not running',
      description: 'No heartbeat from the background worker, so scheduled jobs and notifications are stopped.',
      at: input.heartbeat,
      href: '/settings?tab=system',
      action: 'Open system health',
    });
  }

  for (const p of input.providers) {
    if (p.status === 'CONNECTED' && !p.isDown) continue;
    issues.push({
      id: `provider:${p.id}`,
      severity: 'critical',
      title: `${p.name} is disconnected`,
      description: p.status === 'CONNECTED' ? 'The provider API has stopped responding.' : p.statusMessage || 'The last connection test failed.',
      at: p.lastVerifiedAt,
      resource: p.name,
      href: '/integrations',
      action: 'Check connection',
    });
  }

  const jobs = input.jobs.filter((j) => j.enabled);
  const offline = new Set<string>();
  for (const a of input.agents) {
    const affected = jobs.filter((j) => j.remoteAgentId === a.id).length;
    if (a.status !== 'OFFLINE' || affected === 0) continue;
    offline.add(a.id);
    issues.push({
      id: `agent:${a.id}`,
      severity: 'warning',
      title: `Agent ${a.name} is offline`,
      description: `It has stopped reporting. ${affected} ${affected === 1 ? 'job relies' : 'jobs rely'} on its address.`,
      at: a.lastSeenAt,
      resource: a.name,
      href: `/agents?agent=${a.id}`,
      action: 'View agent',
    });
  }

  const failedRecords = new Set<string>();
  for (const j of jobs) {
    const isWaiting = j.status === 'WAITING_FOR_IP' && !(j.remoteAgentId && offline.has(j.remoteAgentId));
    if (j.status !== 'FAILED' && !isWaiting) continue;
    if (j.status === 'FAILED') failedRecords.add(j.recordId);
    issues.push({
      id: `job:${j.id}`,
      severity: 'warning',
      title: isWaiting ? `${j.name} is waiting for an address` : `${j.name} is failing`,
      description: j.lastError || 'The last run did not succeed.',
      at: j.lastExecutionAt,
      resource: j.recordName,
      href: `/jobs?job=${j.id}`,
      action: 'View job',
    });
  }

  for (const r of input.missingRecords) {
    if (failedRecords.has(r.id)) continue; // already reported through its job
    issues.push({
      id: `record:${r.id}`,
      severity: 'warning',
      title: `${r.name} is missing at the provider`,
      description: r.error,
      at: r.updatedAt,
      resource: r.name,
      href: `/records?record=${encodeURIComponent(r.id)}`,
      action: 'View record',
    });
  }

  if (input.undelivered.count > 0) {
    const n = input.undelivered.count;
    issues.push({
      id: 'notifications',
      severity: 'warning',
      title: `${n} ${n === 1 ? 'notification was' : 'notifications were'} not delivered`,
      description: 'Discord rejected the messages, or every attempt was used up.',
      at: input.undelivered.lastAt,
      href: '/notifications?status=FAILED',
      action: 'Review deliveries',
    });
  }

  return issues.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
}

/** Overall state. The rules are documented in docs/UI-V2.md; keep both in step. */
export function evaluateHealth(input: HealthInput): { status: HealthStatus; summary: string; issues: HealthIssue[] } {
  const issues = findIssues(input);
  const result = (status: HealthStatus, summary: string) => ({ status, summary, issues });
  const jobs = input.jobs.filter((j) => j.enabled);

  if (input.providers.length === 0) return result('SETUP_REQUIRED', 'Connect a DNS provider to start.');
  if (input.jobs.length === 0) return result('SETUP_REQUIRED', 'Create a DDNS job to start updating DNS.');
  if (!input.heartbeat) return result('UNKNOWN', 'The scheduler has not reported yet.');
  if (issues.some((i) => i.id === 'worker')) return result('OFFLINE', 'Automatic updates are stopped.');

  const failing = jobs.filter((j) => j.status === 'FAILED').length;
  if (issues.some((i) => i.id.startsWith('provider:'))) {
    return result('PARTIAL_OUTAGE', 'A DNS provider cannot be reached.');
  }
  if (failing > 0 && failing * 2 >= jobs.length) {
    return result('PARTIAL_OUTAGE', `${failing} of ${jobs.length} active jobs are failing.`);
  }
  if (issues.length > 0) {
    return result('DEGRADED', `${issues.length} ${issues.length === 1 ? 'item needs' : 'items need'} attention.`);
  }
  if (jobs.length === 0) return result('UNKNOWN', 'Every job is paused.');
  if (jobs.every((j) => !j.lastExecutionAt)) return result('UNKNOWN', 'Waiting for the first check.');
  return result('OPERATIONAL', 'DNS matches the detected addresses.');
}
