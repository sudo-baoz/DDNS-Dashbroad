'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ChartSpline, Download } from 'lucide-react';
import clsx from 'clsx';
import { useAnalytics, useJobs, useZones } from '@/lib/queries';
import type { Counts } from '@/lib/analytics';
import { downloadCsv, formatMs, formatRate } from '@/lib/format';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { ActivityChart, HistoryBar, HistoryLegend, LineChart, niceMax } from '@/components/charts/charts';
import { Button, buttonClass } from '@/components/ui/button';
import { DateRangePicker, FilterBar } from '@/components/ui/data';
import { EmptyState, PageHeader, Panel, Private, QueryView, Skeleton, Time, useFormatDate } from '@/components/ui/display';
import { Select } from '@/components/ui/form';
import { DropdownMenu } from '@/components/ui/overlay';

/** Difference with the period before, in words. No comparison without earlier runs. */
function change(now: number | null, before: number | null | undefined, unit: 'points' | 'percent' | 'count'): string {
  if (now === null || before === null || before === undefined) return 'No earlier data';
  const diff = now - before;
  if (unit === 'count') return diff === 0 ? 'Same as before' : `${Math.abs(diff).toLocaleString('en')} ${diff > 0 ? 'more' : 'fewer'} than before`;
  const size = unit === 'points' ? Math.abs(diff) : before ? Math.abs(diff / before) * 100 : 0;
  if (size < 0.1) return 'Same as before';
  return `${diff > 0 ? 'Up' : 'Down'} ${size.toFixed(1)}${unit === 'points' ? ' points' : '%'}`;
}

function Figures({ totals: t, previous: p }: { totals: Counts; previous: Counts | null }) {
  const n = (v: number) => v.toLocaleString('en');
  const items: [string, string, string][] = [
    ['Runs', n(t.total), change(t.total, p?.total, 'count')],
    ['Success rate', formatRate(t.successRate), change(t.successRate, p?.successRate, 'points')],
    ['Updated DNS', n(t.success), change(t.success, p?.success, 'count')],
    ['No change needed', n(t.noChange), change(t.noChange, p?.noChange, 'count')],
    ['Failed', n(t.failed), change(t.failed, p?.failed, 'count')],
    ['Average run time', formatMs(t.avgDurationMs), change(t.avgDurationMs, p?.avgDurationMs, 'percent')],
    ['Address changes', n(t.ipChanges), change(t.ipChanges, p?.ipChanges, 'count')],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line sm:grid-cols-4 2xl:grid-cols-7">
      {items.map(([label, value, note]) => (
        <div key={label} className="bg-surface px-4 py-3.5 last:max-2xl:sm:col-span-2 last:max-sm:col-span-2 sm:px-5">
          <dt className="text-sm text-fg-2">{label}</dt>
          <dd className="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight">{value}</dd>
          <dd className="text-sm text-fg-3">{note}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AnalyticsPage() {
  const [params, setUrl] = useUrlState();
  const [sort, setSort] = useState<'failed' | 'name' | 'slow'>('failed');
  const { mask } = usePrefs();
  const format = useFormatDate();
  const get = (key: string) => params.get(key) ?? '';
  const [from, to] = [params.get('from'), params.get('to')];
  const range = get('range') || (from ? '' : '7d');
  const filters = { jobId: get('jobId'), zoneId: get('zoneId'), ipVersion: get('ip') };
  const query = useAnalytics({ range, from, to, ...filters });
  const jobs = useJobs().data ?? [];
  const zones = useZones().data ?? [];
  const clear = () => setUrl({ jobId: null, zoneId: null, ip: null });
  const data = query.data;
  const stamp = data ? data.window.from.slice(0, 10) : '';

  return (
    <>
      <PageHeader
        title="Analytics"
        description="How reliably jobs run, how long they take, and what makes them fail."
        actions={
          <DropdownMenu
            label="Export"
            trigger={(p) => (
              <Button icon={Download} disabled={!data?.totals.total} {...p}>
                Export CSV
              </Button>
            )}
            items={[
              {
                label: 'Runs over time',
                onSelect: () =>
                  data &&
                  downloadCsv(
                    `pulsedns-runs-${stamp}`,
                    data.buckets.map((b) => ({
                      start: b.start, end: b.end, runs: b.total, updated: b.success, no_change: b.noChange, failed: b.failed,
                      success_rate_percent: b.successRate === null ? '' : Number(b.successRate.toFixed(2)), average_ms: b.avgDurationMs, address_changes: b.ipChanges,
                    }))
                  ),
              },
              {
                label: 'Reliability by job',
                onSelect: () =>
                  data &&
                  downloadCsv(
                    `pulsedns-jobs-${stamp}`,
                    data.jobs.map((j) => ({
                      job: j.name, record: mask(j.record.name), ip_version: j.ipVersion, runs: j.total, updated: j.success, no_change: j.noChange, failed: j.failed,
                      success_rate_percent: j.successRate === null ? '' : Number(j.successRate.toFixed(2)), average_ms: j.avgDurationMs,
                    }))
                  ),
              },
            ]}
          />
        }
      />
      <FilterBar
        active={Object.values(filters).filter(Boolean).length}
        onClear={clear}
        search={<DateRangePicker value={{ range, from, to }} onChange={(r) => setUrl({ range: r.range, from: r.from, to: r.to })} />}
      >
        <Select aria-label="Job" className="md:!w-52" value={filters.jobId} onChange={(e) => setUrl({ jobId: e.target.value })}>
          <option value="">All jobs</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.name}
            </option>
          ))}
        </Select>
        <Select aria-label="Domain" className="md:!w-44" value={filters.zoneId} onChange={(e) => setUrl({ zoneId: e.target.value })}>
          <option value="">All domains</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>
              {mask(z.name)}
            </option>
          ))}
        </Select>
        <Select aria-label="Protocol" className="md:!w-40" value={filters.ipVersion} onChange={(e) => setUrl({ ip: e.target.value })}>
          <option value="">IPv4 and IPv6</option>
          <option>IPv4</option>
          <option>IPv6</option>
        </Select>
      </FilterBar>

      <QueryView
        query={query}
        what="analytics"
        loading={
          <div role="status" className="space-y-6">
            <span className="sr-only">Loading</span>
            <Skeleton className="h-28" />
            <Skeleton className="h-80" />
          </div>
        }
      >
        {(d) =>
          d.totals.total === 0 ? (
            <Panel>
              {jobs.length === 0 && !Object.values(filters).some(Boolean) ? (
                <EmptyState icon={ChartSpline} title="No history yet" action={<Link href="/jobs?new=1" className={buttonClass('primary')}>Create a job</Link>}>
                  Figures appear after the first job has run.
                </EmptyState>
              ) : (
                <EmptyState icon={ChartSpline} title="No runs in this period" action={<Button onClick={() => { clear(); setUrl({ range: '30d', from: null, to: null }); }}>Show the last 30 days</Button>}>
                  Choose a longer range or remove a filter.
                </EmptyState>
              )}
            </Panel>
          ) : (
            <div className={clsx('space-y-6 transition-opacity', query.isPlaceholderData && 'opacity-50')} aria-busy={query.isPlaceholderData}>
              <div>
                <Figures totals={d.totals} previous={d.previous} />
                <p className="mt-2 text-sm text-fg-3">
                  {format(d.window.from, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} to {format(d.window.to, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })}, compared with the same length of time before. Success rate is the share of all runs that ended with DNS up to date, with or without a change.
                </p>
              </div>
              <Panel title="Runs">
                <ActivityChart data={d} className="h-64" />
              </Panel>
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Success rate" description="Gaps mean no runs">
                  <LineChart
                    name="Success rate over time"
                    buckets={d.buckets}
                    bucketMs={d.window.bucketMs}
                    value={(b) => b.successRate}
                    format={formatRate}
                    min={Math.max(0, Math.floor(Math.min(90, ...d.buckets.flatMap((b) => (b.successRate === null ? [] : [b.successRate]))) / 10) * 10)}
                    max={100}
                    color="var(--ok)"
                  />
                </Panel>
                <Panel title="Average run time" description="Whole run: detection, comparison and DNS update. Provider time is not measured separately.">
                  <LineChart
                    name="Average run time"
                    buckets={d.buckets}
                    bucketMs={d.window.bucketMs}
                    value={(b) => b.avgDurationMs}
                    format={(v) => (v === 0 ? '0 ms' : formatMs(v))}
                    min={0}
                    max={niceMax(Math.max(...d.buckets.map((b) => b.avgDurationMs ?? 0)))}
                  />
                </Panel>
              </div>
              <Panel
                title="Reliability by job"
                description="Results of runs that took place, not uptime"
                actions={
                  <Select aria-label="Sort jobs" className="!w-44" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
                    <option value="failed">Most failures first</option>
                    <option value="slow">Slowest first</option>
                    <option value="name">By name</option>
                  </Select>
                }
              >
                <ul className="mb-4 divide-y">
                  {[...d.jobs]
                    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'slow' ? (b.avgDurationMs ?? -1) - (a.avgDurationMs ?? -1) : b.failed - a.failed || a.name.localeCompare(b.name)))
                    .map((j) => (
                      <li key={j.id} className="grid items-center gap-x-6 gap-y-2 py-3 first:pt-0 lg:grid-cols-[minmax(0,240px)_1fr_auto]">
                        <div className="min-w-0">
                          <Link href={`/jobs?job=${j.id}`} className="block truncate font-medium hover:underline">
                            {j.name}
                          </Link>
                          <Private className="block truncate text-xs text-fg-3">{j.record.name}</Private>
                        </div>
                        <HistoryBar job={j} window={d.window} mask={mask} />
                        <dl className="flex gap-5 text-sm tabular-nums lg:w-72 lg:justify-end">
                          {[
                            ['Success', formatRate(j.successRate)],
                            ['Failed', j.total ? j.failed.toLocaleString('en') : '—'],
                            ['Average', formatMs(j.avgDurationMs)],
                          ].map(([label, value]) => (
                            <div key={label} className="lg:w-20 lg:text-right">
                              <dt className="text-xs text-fg-3">{label}</dt>
                              <dd>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      </li>
                    ))}
                </ul>
                <HistoryLegend />
              </Panel>
              <div className="grid items-start gap-6 lg:grid-cols-2">
                <Panel title="Causes of failure" description="By error message" flush>
                  {d.failureCauses.length === 0 ? (
                    <EmptyState icon={ChartSpline} title="No failures in this period" />
                  ) : (
                    <ul className="divide-y">
                      {d.failureCauses.map((c) => (
                        <li key={c.message} className="flex items-start justify-between gap-4 px-4 py-3 text-sm sm:px-5">
                          <span className="min-w-0 break-words">{mask(c.message)}</span>
                          <span className="font-medium tabular-nums">{c.count.toLocaleString('en')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
                <Panel title="Most recent failures" flush>
                  {d.recentFailures.length === 0 ? (
                    <EmptyState icon={ChartSpline} title="No failures in this period" />
                  ) : (
                    <ul className="divide-y">
                      {d.recentFailures.slice(0, 6).map((f) => (
                        <li key={f.id} className="px-4 py-3 text-sm sm:px-5">
                          <div className="flex justify-between gap-4">
                            <Link href={`/jobs?job=${f.job.id}`} className="min-w-0 truncate font-medium hover:underline">
                              {f.job.name}
                            </Link>
                            <span className="text-fg-3">
                              <Time value={f.executedAt} />
                            </span>
                          </div>
                          <p className="break-words text-fg-2">{mask(f.message ?? 'Unknown error')}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
            </div>
          )
        }
      </QueryView>
    </>
  );
}
