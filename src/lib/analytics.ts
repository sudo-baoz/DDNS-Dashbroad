import { Prisma } from '@prisma/client';
import prisma from './prisma';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const RANGES = {
  '1h': { bucketMs: 5 * MINUTE, buckets: 12 },
  '24h': { bucketMs: HOUR, buckets: 24 },
  '7d': { bucketMs: 6 * HOUR, buckets: 28 },
  '30d': { bucketMs: DAY, buckets: 30 },
} as const;
export type RangeKey = keyof typeof RANGES;

const CUSTOM_BUCKETS = [5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY];
const MAX_CUSTOM_MS = 366 * DAY;

export interface Window {
  from: number; // inclusive
  to: number; // exclusive
  bucketMs: number;
}

export interface Filter {
  jobId?: string;
  zoneId?: string;
  ipVersion?: string;
}

export interface Counts {
  total: number;
  success: number;
  noChange: number;
  failed: number;
  avgDurationMs: number | null;
  /** (SUCCESS + NO_CHANGE) / all recorded runs, in percent. Null when nothing ran. */
  successRate: number | null;
  ipChanges: number;
}

/** Offset of a timezone from UTC at a moment, so that buckets start on local hours and midnights. */
export function zoneOffsetMs(timeZone: string, at: number): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return local - Math.floor(at / 1000) * 1000;
  } catch {
    return 0;
  }
}

/** Throws a message for the client when a custom range is unusable. */
export function resolveWindow(
  params: { range?: string | null; from?: string | null; to?: string | null },
  now: number,
  timeZone = 'UTC'
): Window {
  // shortcut: one offset for the whole window, so days across a DST change are an hour off; use per-bucket offsets if that matters
  const offset = zoneOffsetMs(timeZone, now);
  const ceil = (t: number, size: number) => Math.ceil((t + offset) / size) * size - offset;

  if (params.from || params.to) {
    const from = Date.parse(params.from ?? '');
    const to = params.to ? Date.parse(params.to) : now;
    if (Number.isNaN(from) || Number.isNaN(to)) throw new Error('Dates must be valid ISO timestamps.');
    if (from >= to) throw new Error('The start of the range must be before its end.');
    if (to - from > MAX_CUSTOM_MS) throw new Error('A range cannot be longer than 366 days.');
    const bucketMs = CUSTOM_BUCKETS.find((b) => (to - from) / b <= 62) ?? 7 * DAY;
    return { from, to, bucketMs };
  }

  const { bucketMs, buckets } = RANGES[(params.range ?? '24h') as RangeKey] ?? RANGES['24h'];
  const to = ceil(now + 1, bucketMs); // the current bucket is included and still filling
  return { from: to - buckets * bucketMs, to, bucketMs };
}

function executionWhere(w: Pick<Window, 'from' | 'to'>, f: Filter) {
  return Prisma.sql`e."executedAt" >= ${w.from} AND e."executedAt" < ${w.to}
    ${f.jobId ? Prisma.sql`AND j."id" = ${f.jobId}` : Prisma.empty}
    ${f.zoneId ? Prisma.sql`AND r."zoneId" = ${f.zoneId}` : Prisma.empty}
    ${f.ipVersion ? Prisma.sql`AND j."ipVersion" = ${f.ipVersion}` : Prisma.empty}`;
}

const executionJoin = Prisma.sql`FROM "DdnsExecution" e
  JOIN "DdnsJob" j ON j."id" = e."jobId"
  JOIN "DnsRecord" r ON r."id" = j."recordId"`;

interface Tally {
  success: number;
  noChange: number;
  failed: number;
  durationMs: number;
}

/** Runs per job and bucket. SQLite does the counting; only the aggregates leave the database. */
async function tallyRuns(w: Window, f: Filter) {
  const rows = await prisma.$queryRaw<Record<string, bigint | number | string | null>[]>`
    SELECT j."id" AS "jobId",
      CAST((e."executedAt" - ${w.from}) / ${w.bucketMs} AS INTEGER) AS "bucket",
      SUM(e."status" = 'SUCCESS') AS "success",
      SUM(e."status" = 'NO_CHANGE') AS "noChange",
      SUM(e."status" = 'FAILED') AS "failed",
      SUM(e."durationMs") AS "durationMs",
      MAX(CASE WHEN e."status" = 'FAILED' THEN e."message" END) AS "error"
    ${executionJoin} WHERE ${executionWhere(w, f)}
    GROUP BY 1, 2`;
  return rows.map((r) => ({
    jobId: r.jobId as string,
    bucket: Number(r.bucket),
    success: Number(r.success),
    noChange: Number(r.noChange),
    failed: Number(r.failed),
    durationMs: Number(r.durationMs),
    error: (r.error as string | null) ?? null,
  }));
}

function ipChangeWhere(w: Pick<Window, 'from' | 'to'>, f: Filter): Prisma.IpHistoryWhereInput {
  return {
    changedAt: { gte: new Date(w.from), lt: new Date(w.to) },
    record: {
      zoneId: f.zoneId,
      type: f.ipVersion ? (f.ipVersion === 'IPv6' ? 'AAAA' : 'A') : undefined,
      jobs: f.jobId ? { some: { id: f.jobId } } : undefined,
    },
  };
}

function summarize(rows: Tally[], ipChanges: number): Counts {
  const sum = (key: keyof Tally) => rows.reduce((n, r) => n + r[key], 0);
  const [success, noChange, failed] = [sum('success'), sum('noChange'), sum('failed')];
  const total = success + noChange + failed;
  return {
    total,
    success,
    noChange,
    failed,
    ipChanges,
    avgDurationMs: total ? Math.round(sum('durationMs') / total) : null,
    successRate: total ? ((success + noChange) / total) * 100 : null,
  };
}

export async function getAnalytics(w: Window, f: Filter = {}) {
  const previousWindow = { ...w, from: w.from - (w.to - w.from), to: w.from };
  const [rows, changes, previousRows, previousChanges, jobs, recentFailures, causes] = await Promise.all([
    tallyRuns(w, f),
    prisma.ipHistory.findMany({ where: ipChangeWhere(w, f), select: { changedAt: true } }),
    tallyRuns(previousWindow, f),
    prisma.ipHistory.count({ where: ipChangeWhere(previousWindow, f) }),
    prisma.ddnsJob.findMany({
      where: { id: f.jobId, ipVersion: f.ipVersion, record: { zoneId: f.zoneId } },
      select: { id: true, name: true, enabled: true, status: true, ipVersion: true, record: { select: { name: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.ddnsExecution.findMany({
      where: {
        status: 'FAILED',
        executedAt: { gte: new Date(w.from), lt: new Date(w.to) },
        job: { id: f.jobId, ipVersion: f.ipVersion, record: { zoneId: f.zoneId } },
      },
      select: { id: true, message: true, executedAt: true, durationMs: true, job: { select: { id: true, name: true } } },
      orderBy: { executedAt: 'desc' },
      take: 10,
    }),
    prisma.$queryRaw<{ message: string | null; count: bigint }[]>`
      SELECT e."message" AS "message", COUNT(*) AS "count"
      ${executionJoin} WHERE ${executionWhere(w, f)} AND e."status" = 'FAILED'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 5`,
  ]);

  const size = Math.ceil((w.to - w.from) / w.bucketMs);
  const buckets = Array.from({ length: size }, (_, i) => {
    const start = w.from + i * w.bucketMs;
    const end = Math.min(start + w.bucketMs, w.to);
    const ipChanges = changes.filter((c) => c.changedAt.getTime() >= start && c.changedAt.getTime() < end).length;
    return {
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      ...summarize(rows.filter((r) => r.bucket === i), ipChanges),
    };
  });

  return {
    window: { from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString(), bucketMs: w.bucketMs },
    totals: summarize(rows, changes.length),
    // Null, not zero, when nothing ran then: there is nothing to compare with
    previous: previousRows.length ? summarize(previousRows, previousChanges) : null,
    buckets,
    jobs: jobs.map((job) => {
      const mine = rows.filter((r) => r.jobId === job.id);
      const { ipChanges: _unused, ...counts } = summarize(mine, 0);
      const cells = Array.from({ length: size }, (_, i) => {
        const r = mine.find((m) => m.bucket === i);
        if (!r) return null;
        const { ipChanges: _none, ...cell } = summarize([r], 0);
        return { ...cell, error: r.error };
      });
      return { ...job, ...counts, cells };
    }),
    recentFailures,
    failureCauses: causes.map((c) => ({ message: c.message ?? 'Unknown error', count: Number(c.count) })),
  };
}

export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;
