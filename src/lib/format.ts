const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always', style: 'narrow' });

export const isTimezone = (value: string) => {
  try {
    return !!new Intl.DateTimeFormat('en-US', { timeZone: value });
  } catch {
    return false;
  }
};

/** "5m ago", or "in 5m" for the future. */
export function timeAgo(date: string | Date | number, now = Date.now()): string {
  const seconds = Math.round((new Date(date).getTime() - now) / 1000);
  if (Math.abs(seconds) < 5) return 'just now';
  const [unit, size] = UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? UNITS[3];
  return relative.format(Math.trunc(seconds / size), unit);
}

/** "2m 05s" until a moment; "due" once it has passed. */
export function countdown(to: string | Date, now = Date.now()): string {
  const s = Math.ceil((new Date(to).getTime() - now) / 1000);
  if (s <= 0) return 'due';
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  if (d) return `${d}d ${two(h)}h`;
  if (h) return `${h}h ${two(m)}m`;
  return m ? `${m}m ${two(s % 60)}s` : `${s}s`;
}

export function formatInterval(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1) return '<1 ms';
  return ms < 10_000 ? `${Math.round(ms).toLocaleString('en')} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function formatRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return '—';
  // Never round a run with failures up to 100%
  return `${rate === 100 ? 100 : (Math.floor(rate * 10) / 10).toFixed(1)}%`;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text) && typeof value !== 'number') text = `'${text}`; // spreadsheets would run it as a formula
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const columns = Object.keys(rows[0]);
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n');
}

export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const EVENT_LABELS: Record<string, string> = {
  DNS_UPDATE: 'DNS update',
  DNS_DRIFT: 'DNS drift',
  IP_CHANGE: 'IP change',
  AGENT_REPORT: 'Agent report',
  AGENT_TOKEN_CREATE: 'Agent created',
  AGENT_TOKEN_REVOKE: 'Agent revoked',
  PROVIDER_CONNECT: 'Provider connected',
  PROVIDER_DISCONNECT: 'Provider disconnected',
  PROVIDER_ERROR: 'Provider error',
  ZONE_SYNC: 'Zone sync',
  RECORD_CREATE: 'Record created',
  RECORD_UPDATE: 'Record updated',
  JOB_CREATE: 'Job created',
  JOB_UPDATE: 'Job updated',
  JOB_DELETE: 'Job deleted',
  JOB_EXECUTE: 'Manual run',
  SETTINGS_UPDATE: 'Settings changed',
};
export const EVENT_TYPES = Object.keys(EVENT_LABELS);
export const eventLabel = (action: string) => EVENT_LABELS[action] ?? action;

/** Where the thing a log entry is about can be seen. */
export function eventHref(log: { action: string; metadata: string | null }): string | null {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(log.metadata || '{}');
  } catch {
    // Unreadable metadata: no link
  }
  if (log.action === 'JOB_DELETE' || log.action === 'AGENT_TOKEN_REVOKE') return null;
  const link = (page: string, param: string, id: unknown) => `/${page}?${param}=${encodeURIComponent(String(id))}`;
  if (meta.jobId) return link('jobs', 'job', meta.jobId);
  if (meta.agentId) return link('agents', 'agent', meta.agentId);
  if (meta.recordId) return meta.deleteFromProvider === undefined ? link('records', 'record', meta.recordId) : null;
  if (meta.deliveryId) return '/notifications';
  if (log.action.startsWith('PROVIDER')) return '/integrations';
  if (log.action === 'ZONE_SYNC') return '/domains';
  return null;
}

/** Same rule as the API: an A record holds IPv4, an AAAA record holds IPv6. Null when valid. */
export function addressError(type: 'A' | 'AAAA', value: string): string | null {
  const text = value.trim();
  if (!text) return 'Enter an address.';
  if (type === 'A') {
    const isValid = /^(\d{1,3}\.){3}\d{1,3}$/.test(text) && text.split('.').every((n) => Number(n) <= 255 && String(Number(n)) === n);
    return isValid ? null : text.includes(':') ? 'This is an IPv6 address. An A record needs IPv4.' : 'Enter an IPv4 address such as 198.51.100.1.';
  }
  const isValid = /^[0-9a-f:.]+$/i.test(text) && text.includes(':') && URL.canParse(`http://[${text}]`);
  return isValid ? null : text.includes('.') && !text.includes(':') ? 'This is an IPv4 address. An AAAA record needs IPv6.' : 'Enter an IPv6 address such as 2001:db8::1.';
}

export const formatTtl = (ttl: number) => (ttl === 1 ? 'Auto' : formatInterval(ttl));
