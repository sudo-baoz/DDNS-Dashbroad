export type AgentStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN';

const DEFAULT_REPORT_INTERVAL_SEC = 300; // the documented cron schedule
const MIN_OFFLINE_AFTER_SEC = 15 * 60;

/**
 * PulseDNS cannot see an agent's own schedule, so it expects a report at least as often as the
 * agent's fastest enabled job runs (5 minutes without jobs). An agent is offline after missing
 * three of those, and never before 15 minutes. One that never reported is unknown, not offline.
 */
export function agentStatus(
  lastSeenAt: Date | string | null | undefined,
  enabledJobIntervals: number[],
  now = Date.now()
): AgentStatus {
  if (!lastSeenAt) return 'UNKNOWN';
  const expected = enabledJobIntervals.length ? Math.min(...enabledJobIntervals) : DEFAULT_REPORT_INTERVAL_SEC;
  const offlineAfterMs = Math.max(3 * expected, MIN_OFFLINE_AFTER_SEC) * 1000;
  return now - new Date(lastSeenAt).getTime() <= offlineAfterMs ? 'ONLINE' : 'OFFLINE';
}
