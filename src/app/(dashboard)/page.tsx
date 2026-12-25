'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarClock, ChartSpline, History, Timer } from 'lucide-react';
import clsx from 'clsx';
import { useAnalytics, useStats, type Stats } from '@/lib/queries';
import type { HealthStatus } from '@/lib/health';
import { eventHref, formatMs, formatRate } from '@/lib/format';
import { usePersisted } from '@/lib/use-persisted';
import { usePrefs } from '@/components/Providers';
import { Button, buttonClass } from '@/components/ui/button';
import {
  Countdown,
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  Private,
  QueryView,
  Skeleton,
  StatusIcon,
  Time,
  severityLabel,
  severityTone,
  textLink,
  type Tone,
} from '@/components/ui/display';
import { Segmented } from '@/components/ui/data';
import { Tooltip } from '@/components/ui/overlay';
import { ActivityChart, HistoryBar, HistoryLegend, Sparkline, rateSummary } from '@/components/charts/charts';
import { Topology } from '@/components/dashboard/Topology';
import { PublicIp } from '@/components/dashboard/PublicIp';
import { SETUP_STEPS, useSetup } from '@/components/dashboard/setup';

const HEALTH: Record<HealthStatus, { label: string; tone: Tone; edge: string }> = {
  OPERATIONAL: { label: 'Operational', tone: 'ok', edge: 'border-l-ok' },
  DEGRADED: { label: 'Degraded', tone: 'warn', edge: 'border-l-warn' },
  PARTIAL_OUTAGE: { label: 'Partial outage', tone: 'bad', edge: 'border-l-bad' },
  OFFLINE: { label: 'Offline', tone: 'bad', edge: 'border-l-bad' },
  SETUP_REQUIRED: { label: 'Setup required', tone: 'info', edge: 'border-l-primary' },
  UNKNOWN: { label: 'Unknown', tone: 'neutral', edge: 'border-l-control' },
};

/** The answer to "is everything working?", with every cause right under it. */
function Health({ stats }: { stats: Stats }) {
  const { status, summary, issues } = stats.health;
  const { label, tone, edge } = HEALTH[status];
  const { mask } = usePrefs();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? issues : issues.slice(0, 3);
  return (
    <section aria-label="System health" className={clsx('rounded-lg border border-l-[3px] bg-surface', edge)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 sm:px-5">
        <StatusIcon tone={tone} className="!h-6 !w-6" />
        <h2 className="text-xl font-semibold">{label}</h2>
        <p className="w-full text-fg-2 sm:w-auto">{mask(summary)}</p>
        <p className="text-sm text-fg-3 sm:ml-auto">
          {stats.metrics.lastSuccessfulUpdate ? <>Last successful check <Time value={stats.metrics.lastSuccessfulUpdate} /></> : 'No successful check yet'}
        </p>
      </div>
      {issues.length > 0 && (
        <div className="border-t">
          <h3 className="sr-only">Attention required</h3>
          <ul className="divide-y">
            {shown.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                <StatusIcon tone={i.severity === 'critical' ? 'bad' : 'warn'} className="self-start sm:mt-0.5" />
                <div className="min-w-0 flex-1 basis-60">
                  <p className="font-medium">
                    <span className="sr-only">{i.severity === 'critical' ? 'Critical: ' : 'Warning: '}</span>
                    {mask(i.title)}
                  </p>
                  <p className="break-words text-sm text-fg-2">
                    {mask(i.description)} {i.at && <span className="text-fg-3">(<Time value={i.at} />)</span>}
                  </p>
                </div>
                <Link href={i.href} className={clsx(buttonClass('secondary', 'sm'), 'max-sm:ml-[34px]')}>
                  {i.action}
                </Link>
              </li>
            ))}
          </ul>
          {issues.length > 3 && (
            <button onClick={() => setShowAll(!showAll)} aria-expanded={showAll} className="h-10 w-full border-t text-sm font-medium text-fg-2 hover:bg-hover">
              {showAll ? 'Show fewer' : `Show ${issues.length - 3} more`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function SetupGuide() {
  const { done, next, isLoading } = useSetup();
  const [hidden, setHidden] = usePersisted<'yes' | 'no'>('pulsedns_setup_hidden', 'no');
  if (isLoading || hidden === 'yes') return null;
  const count = SETUP_STEPS.filter((s) => done[s.id]).length;
  return (
    <Panel
      title="Set up automatic updates"
      description={`${count} of ${SETUP_STEPS.length} steps done`}
      actions={
        <Button variant="ghost" size="sm" onClick={() => setHidden('yes')}>
          Hide
        </Button>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-6">
        <ol className="grid gap-x-10 gap-y-2 sm:grid-cols-2">
          {SETUP_STEPS.map((s) => (
            <li key={s.id} className={clsx('flex items-center gap-2.5', done[s.id] ? 'text-fg-3' : s.id === next ? 'font-medium' : 'text-fg-2')}>
              <StatusIcon tone={done[s.id] ? 'ok' : 'neutral'} />
              {s.title}
              {done[s.id] && <span className="sr-only">(done)</span>}
              {s.optional && <span className="text-sm font-normal text-fg-3">optional</span>}
            </li>
          ))}
        </ol>
        <Link href="/onboarding" className={buttonClass('primary')}>
          {count ? 'Continue setup' : 'Start setup'}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </Panel>
  );
}

function Metrics({ stats }: { stats: Stats }) {
  const { data } = useAnalytics({ range: '24h' });
  const m = stats.metrics;
  const online = stats.agents.filter((a) => a.status === 'ONLINE').length;
  const values = (key: 'successRate' | 'avgDurationMs') => data?.buckets.map((b) => b[key]) ?? [];
  const items: { label: string; value: string; note: string; href: string; spark?: (number | null)[]; hint?: string }[] = [
    { label: 'Managed domains', value: String(m.totalDomains), note: `${m.connectedProvidersCount} connected ${m.connectedProvidersCount === 1 ? 'provider' : 'providers'}`, href: '/domains' },
    { label: 'DNS records', value: String(m.totalRecords), note: `${m.activeDDNSRecords} managed`, href: '/records' },
    { label: 'Active jobs', value: String(m.activeJobs), note: m.totalJobs > m.activeJobs ? `${m.totalJobs - m.activeJobs} paused` : 'None paused', href: '/jobs' },
    {
      label: 'Success rate',
      value: formatRate(data?.totals.successRate),
      note: data?.totals.total ? `${data.totals.total.toLocaleString('en')} runs in 24h` : 'No runs in 24h',
      href: '/analytics',
      spark: values('successRate'),
      hint: 'Share of recorded runs in the last 24 hours that ended with DNS up to date, whether or not a change was needed.',
    },
    {
      label: 'Average latency',
      value: formatMs(data?.totals.avgDurationMs),
      note: 'Per run, last 24h',
      href: '/analytics',
      spark: values('avgDurationMs'),
      hint: 'Time of a whole run: finding the address, comparing it, and updating DNS when needed.',
    },
    { label: 'Remote agents', value: stats.agents.length ? `${online}/${stats.agents.length}` : '0', note: stats.agents.length ? 'online' : 'None connected', href: '/agents' },
  ];
  return (
    <section aria-label="Key figures" className="overflow-hidden rounded-lg border bg-line">
      <ul className="grid grid-cols-2 gap-px md:grid-cols-3 xl:grid-cols-6">
        {items.map((i) => (
          <li key={i.label} className="bg-surface">
            <Tooltip text={i.hint} className="block h-full">
              <Link href={i.href} title={i.hint ? undefined : `Open ${i.label.toLowerCase()}`} className="flex h-full flex-col px-4 py-3.5 transition-colors hover:bg-hover/60 sm:px-5">
                <span className="text-sm text-fg-2">{i.label}</span>
                <span className="mt-1 flex items-center justify-between gap-3">
                  <span className="whitespace-nowrap text-2xl font-semibold tabular-nums tracking-tight">{i.value}</span>
                  {i.spark && <Sparkline values={i.spark} className="min-w-0 max-w-[72px] max-sm:hidden" />}
                </span>
                <span className="text-sm text-fg-3">{i.note}</span>
              </Link>
            </Tooltip>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Range = '1h' | '24h' | '7d' | '30d';

function Runs() {
  const [range, setRange] = useState<Range>('24h');
  const query = useAnalytics({ range });
  const { mask } = usePrefs();
  return (
    <>
      <Panel
        title="Runs"
        description="Checks and updates, by result"
        actions={
          <Segmented<Range> label="Time range" value={range} onChange={setRange} options={['1h', '24h', '7d', '30d'].map((r) => ({ value: r as Range, label: r }))} />
        }
      >
        <QueryView query={query} what="run history" loading={<Skeleton className="h-64" />}>
          {(data) =>
            data.totals.total === 0 ? (
              <EmptyState icon={ChartSpline} title="No runs in this period">
                Results appear here after a job has run.
              </EmptyState>
            ) : (
              <div className={clsx('transition-opacity', query.isPlaceholderData && 'opacity-50')}>
                <ActivityChart data={data} />
              </div>
            )
          }
        </QueryView>
      </Panel>
      <Panel title="Job health history" description="Results of the runs that took place. This is not an uptime measurement.">
        <QueryView query={query} what="job history" loading={<Skeleton className="h-40" />}>
          {(data) =>
            data.jobs.length === 0 ? (
              <EmptyState icon={Timer} title="No jobs yet" />
            ) : (
              <>
                <ul className={clsx('mb-4 space-y-4 transition-opacity', query.isPlaceholderData && 'opacity-50')}>
                  {[...data.jobs]
                    .sort((a, b) => b.failed - a.failed)
                    .slice(0, 6)
                    .map((job) => (
                      <li key={job.id}>
                        <div className="mb-1.5 flex items-baseline justify-between gap-4 text-sm">
                          <Link href={`/jobs?job=${job.id}`} className="min-w-0 truncate font-medium hover:underline">
                            {job.name}
                          </Link>
                          <span className={clsx('whitespace-nowrap tabular-nums', job.failed ? 'text-bad-text' : 'text-fg-3')}>{rateSummary(job)}</span>
                        </div>
                        <HistoryBar job={job} window={data.window} mask={mask} />
                      </li>
                    ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <HistoryLegend />
                  {data.jobs.length > 6 && (
                    <Link href="/analytics" className={clsx(textLink, 'text-sm')}>
                      All {data.jobs.length} jobs
                    </Link>
                  )}
                </div>
              </>
            )
          }
        </QueryView>
      </Panel>
    </>
  );
}

function Upcoming({ stats }: { stats: Stats }) {
  const next = stats.jobs.filter((j) => j.enabled && j.nextExecutionAt).slice(0, 5);
  return (
    <Panel title="Upcoming jobs" flush>
      {next.length === 0 ? (
        <EmptyState icon={CalendarClock} title="Nothing scheduled">
          {stats.jobs.length ? 'Every job is paused.' : 'Create a job to schedule checks.'}
        </EmptyState>
      ) : (
        <ul className="divide-y">
          {next.map((j) => (
            <li key={j.id}>
              <Link href={`/jobs?job=${j.id}`} className="flex items-center justify-between gap-4 px-4 py-2.5 hover:bg-hover/60 sm:px-5">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{j.name}</span>
                  <Private className="block truncate text-xs text-fg-3">{j.record.name}</Private>
                </span>
                <span className="text-sm text-fg-2">
                  <Countdown to={j.nextExecutionAt} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RecentActivity({ stats }: { stats: Stats }) {
  return (
    <Panel
      title="Recent activity"
      flush
      actions={
        <Link href="/activity" className={clsx(textLink, 'text-sm')}>
          View all
        </Link>
      }
    >
      {stats.recentActivity.length === 0 ? (
        <EmptyState icon={History} title="Nothing yet" />
      ) : (
        <ul className="divide-y">
          {stats.recentActivity.slice(0, 7).map((log) => (
            <li key={log.id} className="flex gap-3 px-4 py-2.5 sm:px-5">
              <StatusIcon tone={severityTone(log.severity)} className="mt-px" />
              <div className="min-w-0">
                <Link href={eventHref(log) ?? `/activity?event=${log.id}`} className="line-clamp-2 break-words text-sm hover:underline">
                  <span className="sr-only">{severityLabel(log.severity)}: </span>
                  <Private mono={false}>{log.description}</Private>
                </Link>
                <span className="text-xs text-fg-3">
                  <Time value={log.createdAt} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function OverviewPage() {
  const query = useStats();
  const { data: stats, error } = query;

  if (!stats) {
    return (
      <>
        <PageHeader title="Overview" />
        {error ? (
          <Panel>
            <ErrorState what="the overview" error={error} onRetry={query.refetch} />
          </Panel>
        ) : (
          <div role="status" className="space-y-6">
            <span className="sr-only">Loading</span>
            <Skeleton className="h-16" />
            <Skeleton className="h-28" />
            <div className="grid gap-6 xl:grid-cols-3">
              <Skeleton className="h-80 xl:col-span-2" />
              <Skeleton className="h-80" />
            </div>
          </div>
        )}
      </>
    );
  }

  const hasJobs = stats.jobs.length > 0;
  return (
    <>
      <PageHeader title="Overview" />
      <Health stats={stats} />
      {stats.health.status === 'SETUP_REQUIRED' && <SetupGuide />}
      <Metrics stats={stats} />
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {hasJobs && <Topology stats={stats} />}
          <Runs />
        </div>
        <div className="grid min-w-0 items-start gap-6 md:grid-cols-2 xl:grid-cols-1">
          <PublicIp stats={stats} />
          <Upcoming stats={stats} />
          <div className="min-w-0 md:col-span-2 xl:col-span-1">
            <RecentActivity stats={stats} />
          </div>
        </div>
      </div>
    </>
  );
}
