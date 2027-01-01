'use client';

import { usePathname } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Analytics } from './analytics';
import type { HealthIssue, HealthStatus } from './health';
import type { AgentStatus } from './agent-status';

export class ApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

/** JSON request to our own API. Rejects with the server's message on any non-2xx answer. */
export async function api<T = any>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' }, // required for every change
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('PulseDNS cannot be reached. Check your connection to the server.');
  }
  if (res.status === 401 && window.location.pathname !== '/login') {
    const { pathname, search } = window.location;
    window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error || data?.message || `The server answered with HTTP ${res.status}.`, res.status);
  // The connection was lost halfway, or something in between answered with a page of its own
  if (data === null) throw new ApiError('The answer of the server could not be read. Try again.', res.status);
  return data;
}

export type Provider = {
  id: string;
  name: string;
  provider: string;
  status: string;
  statusMessage: string | null;
  lastVerifiedAt: string | null;
  isDown?: boolean;
  _count?: { zones: number; records: number };
};
export type JobStatus = 'IDLE' | 'SUCCESS' | 'FAILED' | 'WAITING_FOR_IP';
export type JobSummary = {
  id: string;
  name: string;
  enabled: boolean;
  status: JobStatus;
  lastError: string | null;
  ipVersion: 'IPv4' | 'IPv6';
  sourceMode: 'SERVER_IP' | 'REMOTE_AGENT';
  remoteAgentId: string | null;
  intervalSeconds: number;
  lastExecutionAt: string | null;
  nextExecutionAt: string | null;
  record: { id: string; name: string; type: string; content: string; providerId: string };
};
export type AgentSummary = {
  id: string;
  name: string;
  status: AgentStatus;
  lastSeenAt: string | null;
  lastReportedIPv4: string | null;
  lastReportedIPv6: string | null;
};
export type Log = {
  id: string;
  action: string;
  severity: 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS';
  description: string;
  metadata: string | null;
  createdAt: string;
};
export type IpChange = { oldIp: string | null; newIp: string; changedAt: string } | null;
export type Stats = {
  metrics: Record<string, any>;
  version: string;
  dashboardName: string;
  timezone: string;
  health: { status: HealthStatus; summary: string; issues: HealthIssue[] };
  jobs: JobSummary[];
  agents: AgentSummary[];
  serverIpChanges: { IPv4: IpChange; IPv6: IpChange };
  notifications: { enabled: boolean; configured: boolean; status: string };
  recentActivity: Log[];
  connectedProviders: Provider[];
};
export type Zone = {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  provider: Provider;
  _count: { records: number };
  managedRecords: number;
  activeJobs: number;
  issues: number;
  lastSyncedAt: string;
};
export type DnsRecord = {
  id: string;
  name: string;
  type: 'A' | 'AAAA';
  content: string;
  proxied: boolean;
  ttl: number;
  isManaged: boolean;
  lastDetectedIp: string | null;
  lastUpdatedAt: string | null;
  reconcileError: string | null;
  updatedAt: string;
  zone: { id: string; name: string };
  provider: Provider;
  jobs: { id: string; name: string; enabled: boolean; status: JobStatus; intervalSeconds: number; nextExecutionAt: string | null }[];
};
export type Execution = {
  id: string;
  detectedIp: string;
  previousIp: string | null;
  status: 'SUCCESS' | 'NO_CHANGE' | 'FAILED';
  message: string | null;
  durationMs: number;
  executedAt: string;
};
export type Job = Omit<JobSummary, 'record'> & {
  recordId: string;
  record: DnsRecord;
  remoteAgent: (AgentSummary & { id: string }) | null;
  executions: Execution[];
};
export type Agent = AgentSummary & {
  lastReportedIPv4At: string | null;
  lastReportedIPv6At: string | null;
  createdAt: string;
  jobs: (Pick<JobSummary, 'id' | 'name' | 'ipVersion' | 'enabled' | 'status' | 'lastError' | 'intervalSeconds'> & {
    record?: { id: string; name: string; type: string; content: string };
  })[];
};
export type IpHistoryRow = {
  id: string;
  oldIp: string | null;
  newIp: string;
  source: string;
  changedAt: string;
  record: { id: string; name: string; type: string };
};
export type Delivery = {
  id: string;
  eventType: string;
  severity: Log['severity'];
  title: string;
  description: string;
  domain: string | null;
  status: 'PENDING' | 'SENDING' | 'SENT' | 'RETRYING' | 'FAILED' | 'CANCELLED';
  attemptCount: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastError: string;
  responseCode: number | null;
  sentAt: string | null;
  createdAt: string;
};
export type IpDetection = {
  ipv4: string | null;
  ipv4Service?: string;
  ipv4LatencyMs?: number;
  ipv4Error?: string;
  ipv6: string | null;
  ipv6Service?: string;
  ipv6LatencyMs?: number;
  ipv6Error?: string;
  timestamp: string;
};

/** React Query pauses these while the tab is hidden and shares one request between components. */
const LIVE_MS = 20_000;
const live = { refetchInterval: LIVE_MS };

const query = (params: Record<string, string | number | null | undefined>) =>
  new URLSearchParams(
    Object.entries(params).flatMap(([k, v]) => (v === null || v === undefined || v === '' ? [] : [[k, String(v)]]))
  ).toString();

export const useStats = () =>
  useQuery({ queryKey: ['stats'], queryFn: () => api<Stats>('/api/dashboard/stats'), ...live, enabled: usePathname() !== '/login' });
export const useIpDetection = () =>
  useQuery({
    queryKey: ['ip'],
    queryFn: () => api<IpDetection>('/api/ip/detect'),
    staleTime: 5 * 60_000, // each call goes out to public mirrors
  });
export const useIpHistory = (params: Record<string, string | undefined>, enabled = true) =>
  useQuery({
    queryKey: ['ip-history', params],
    queryFn: () => api<{ history: IpHistoryRow[] }>(`/api/ip/history?${query(params)}`).then((d) => d.history),
    enabled,
  });
export const useZones = (enabled = true) =>
  useQuery({ queryKey: ['zones'], queryFn: () => api<{ zones: Zone[] }>('/api/zones').then((d) => d.zones), enabled });
export const useRecords = (enabled = true) =>
  useQuery({
    queryKey: ['records'],
    queryFn: () => api<{ records: DnsRecord[] }>('/api/records').then((d) => d.records),
    enabled,
  });
export const useJobs = (enabled = true) =>
  useQuery({ queryKey: ['jobs'], queryFn: () => api<{ jobs: Job[] }>('/api/jobs').then((d) => d.jobs), enabled, ...live });
export const useJob = (id: string | null) =>
  useQuery({
    queryKey: ['jobs', id],
    queryFn: () => api<{ job: Job }>(`/api/jobs/${id}`).then((d) => d.job),
    enabled: !!id,
    ...live,
  });
export const useAgents = (enabled = true) =>
  useQuery({
    queryKey: ['agents'],
    queryFn: () => api<{ agents: Agent[] }>('/api/agent/tokens').then((d) => d.agents),
    enabled,
    ...live,
  });
export const useAgent = (id: string | null) =>
  useQuery({
    queryKey: ['agents', id],
    queryFn: () => api<{ agent: Agent; history: IpHistoryRow[]; logs: Log[] }>(`/api/agent/tokens/${id}`),
    enabled: !!id,
    ...live,
  });
export const useProviders = () =>
  useQuery({
    queryKey: ['providers'],
    queryFn: () => api<{ connectedProviders: Provider[]; catalog: any[] }>('/api/providers'),
  });
export const useAnalytics = (params: Record<string, string | null | undefined>) =>
  useQuery({
    queryKey: ['analytics', params],
    queryFn: () => api<Analytics>(`/api/analytics?${query(params)}`),
    placeholderData: keepPreviousData, // keep the chart on screen while another range loads
    refetchInterval: 60_000,
  });
export type LogPage = { logs: Log[]; pagination: { page: number; limit: number; total: number; totalPages: number } };
export const activityUrl = (params: Record<string, string | number | null | undefined>) => `/api/activity?${query(params)}`;
export const useActivity = (
  params: Record<string, string | number | null | undefined>,
  { enabled = true, isLive = true } = {}
) =>
  useQuery({
    queryKey: ['activity', params],
    queryFn: () => api<LogPage>(activityUrl(params)),
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: isLive ? LIVE_MS : false,
  });
export const useDeliveries = (params: Record<string, string | number | null | undefined>) =>
  useQuery({
    queryKey: ['deliveries', params],
    queryFn: () =>
      api<{ deliveries: Delivery[]; total: number; totalPages: number; counts: Record<string, number> }>(
        `/api/notifications/history?${query(params)}`
      ),
    placeholderData: keepPreviousData,
    ...live,
  });
export const useNotificationSettings = () =>
  useQuery({
    queryKey: ['notification-settings'],
    queryFn: () => api('/api/notifications/settings').then((d) => d.settings as Record<string, any>),
  });
export const useSettings = () =>
  useQuery({
    queryKey: ['settings'],
    queryFn: () => api<{ settings: Record<string, any>; system: Record<string, any> }>('/api/settings'),
  });

/** Refresh what a change can affect. Mounted queries refetch; the rest are only marked stale. */
export function useInvalidate() {
  const client = useQueryClient();
  return (...keys: string[]) =>
    Promise.all(['stats', 'activity', ...keys].map((key) => client.invalidateQueries({ queryKey: [key] })));
}
