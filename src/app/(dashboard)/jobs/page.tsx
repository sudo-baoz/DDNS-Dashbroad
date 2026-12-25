'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { History, Pause, Pencil, Play, Plus, Radio, Server, Timer, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { useAnalytics, useJob, useJobs, type Job } from '@/lib/queries';
import { formatInterval, formatMs } from '@/lib/format';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { HistoryBar, HistoryLegend, rateSummary } from '@/components/charts/charts';
import { JobDialog } from '@/components/forms/JobForm';
import { RelatedActivity, useJobActions } from '@/components/lists';
import { Button, CopyButton, IconButton } from '@/components/ui/button';
import { FilterBar } from '@/components/ui/data';
import { Badge, Countdown, Details, EmptyState, JobStatusLabel, PageHeader, Panel, Private, QueryView, RUN, SectionTitle, Skeleton, StatusIndicator, Time, jobLabel, textLink } from '@/components/ui/display';
import { SearchInput, Select } from '@/components/ui/form';
import { SideDrawer } from '@/components/ui/overlay';

type DialogState = { job?: Job; recordId?: string; key: number } | null;

function Source({ job }: { job: Job }) {
  const Icon = job.sourceMode === 'SERVER_IP' ? Server : Radio;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Icon className="h-4 w-4 shrink-0 text-fg-3" aria-hidden />
      {job.sourceMode === 'SERVER_IP' ? (
        'This server'
      ) : job.remoteAgent ? (
        <Link href={`/agents?agent=${job.remoteAgent.id}`} className="truncate hover:underline">
          {job.remoteAgent.name}
        </Link>
      ) : (
        <span className="text-bad-text">Agent was removed</span>
      )}
    </span>
  );
}

const Fact = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => (
  <div className={clsx('min-w-0', className)}>
    <dt className="text-xs text-fg-3">{label}</dt>
    <dd className="mt-0.5 truncate text-sm">{children}</dd>
  </div>
);

export default function JobsPage() {
  const [params, setUrl] = useUrlState();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [dialog, setDialog] = useState<DialogState>(null);
  const query = useJobs();
  const actions = useJobActions();
  const { mask } = usePrefs();
  const status = params.get('status') ?? '';
  const source = params.get('source') ?? '';
  const isNew = params.get('new');

  useEffect(() => {
    if (!isNew) return;
    setDialog({ key: Date.now(), recordId: params.get('recordId') ?? undefined });
    setUrl({ new: null, recordId: null });
  }, [isNew, params, setUrl]);

  const shown = (query.data ?? []).filter(
    (j) =>
      `${j.name} ${j.record.name} ${j.remoteAgent?.name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!status || jobLabel(j) === status) &&
      (!source || j.sourceMode === source)
  );
  const clear = () => {
    setSearch('');
    setUrl({ q: null, status: null, source: null });
  };
  const create = () => setDialog({ key: Date.now() });
  const paused = query.data?.filter((j) => !j.enabled).length ?? 0;

  return (
    <>
      <PageHeader
        title="DDNS jobs"
        description={query.data?.length ? `${query.data.length - paused} active, ${paused} paused. Jobs run on the server, also when this page is closed.` : 'Jobs check an address on a schedule and update DNS when it changes.'}
        actions={
          <Button variant="primary" icon={Plus} onClick={create}>
            Create DDNS Job
          </Button>
        }
      />
      <QueryView
        query={query}
        what="jobs"
        loading={
          <div role="status" className="space-y-3">
            <span className="sr-only">Loading</span>
            {[1, 2, 3].map((n) => (
              <Skeleton key={n} className="h-36" />
            ))}
          </div>
        }
      >
        {(all) =>
          all.length === 0 ? (
            <Panel>
              <EmptyState icon={Timer} title="No jobs yet" action={<Button variant="primary" onClick={create}>Create first job</Button>}>
                Choose a DNS record, where its address comes from, and how often to check.
              </EmptyState>
            </Panel>
          ) : (
            <div className="space-y-4">
              <FilterBar
                active={[status, source].filter(Boolean).length}
                onClear={clear}
                search={<SearchInput label="Search jobs" value={search} onChange={(q) => { setSearch(q); setUrl({ q }); }} />}
              >
                <Select aria-label="Status" className="md:!w-44" value={status} onChange={(e) => setUrl({ status: e.target.value })}>
                  <option value="">Any status</option>
                  {['In sync', 'Failing', 'Waiting for IP', 'Not run yet', 'Paused'].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
                <Select aria-label="IP source" className="md:!w-44" value={source} onChange={(e) => setUrl({ source: e.target.value })}>
                  <option value="">Any IP source</option>
                  <option value="SERVER_IP">This server</option>
                  <option value="REMOTE_AGENT">Remote agent</option>
                </Select>
              </FilterBar>
              {shown.length === 0 ? (
                <Panel>
                  <EmptyState icon={Timer} title="No jobs match" action={<Button onClick={clear}>Clear filters</Button>} />
                </Panel>
              ) : (
                <div className="divide-y overflow-hidden rounded-lg border bg-surface">
                  {shown.map((job) => (
                    <JobRow key={job.id} job={job} actions={actions} onOpen={() => setUrl({ job: job.id })} onEdit={() => setDialog({ job, key: Date.now() })} mask={mask} />
                  ))}
                </div>
              )}
            </div>
          )
        }
      </QueryView>
      <JobDrawer id={params.get('job')} onClose={() => setUrl({ job: null })} actions={actions} onEdit={(job) => setDialog({ job, key: Date.now() })} />
      <JobDialog state={dialog} onClose={() => setDialog(null)} />
      {actions.dialog}
    </>
  );
}

type Actions = ReturnType<typeof useJobActions>;

function JobRow({ job, actions, onOpen, onEdit, mask }: { job: Job; actions: Actions; onOpen: () => void; onEdit: () => void; mask: (t: string) => string }) {
  const last = job.executions[0];
  return (
    <article aria-label={job.name} className="px-4 py-4 transition-colors hover:bg-hover/30 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="min-w-0 break-words text-lg font-medium">
              <button onClick={onOpen} className="text-left hover:underline">
                {job.name}
              </button>
            </h2>
            <JobStatusLabel job={job} />
          </div>
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-sm text-fg-2">
            <Badge>{job.record.type}</Badge>
            <Private className="truncate">{job.record.name}</Private>
          </p>
        </div>
        <div className="-mr-2 flex items-center sm:mr-0 sm:gap-1">
          <Button size="sm" icon={Play} loading={actions.busy === `run:${job.id}`} onClick={() => actions.run(job)} className="mr-1">
            Run now
          </Button>
          <IconButton icon={History} label="Execution History" onClick={onOpen} />
          <IconButton icon={Pencil} label="Edit Job" onClick={onEdit} />
          <IconButton icon={job.enabled ? Pause : Play} label={job.enabled ? 'Pause Job' : 'Resume Job'} loading={actions.busy === `toggle:${job.id}`} onClick={() => actions.toggle(job)} />
          <IconButton icon={Trash2} label="Delete Job" tone="danger" onClick={() => actions.askDelete(job)} />
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        <Fact label="Address source">
          <Source job={job} />
        </Fact>
        <Fact label="Protocol">{job.ipVersion}</Fact>
        <Fact label="Interval">{formatInterval(job.intervalSeconds)}</Fact>
        <Fact label="Last run">
          <Time value={job.lastExecutionAt} />
        </Fact>
        <Fact label="Last result">{last ? <StatusIndicator tone={RUN[last.status].tone}>{RUN[last.status].label}</StatusIndicator> : 'No runs yet'}</Fact>
        <Fact label="Next run">{job.enabled ? <Countdown to={job.nextExecutionAt} /> : 'Paused'}</Fact>
      </dl>
      {job.lastError && <p className="mt-3 break-words border-l-2 border-bad pl-3 text-sm text-fg-2">{mask(job.lastError)}</p>}
    </article>
  );
}

function JobDrawer({ id, onClose, actions, onEdit }: { id: string | null; onClose: () => void; actions: Actions; onEdit: (job: Job) => void }) {
  const query = useJob(id);
  const analytics = useAnalytics({ range: '24h', jobId: id });
  const job = query.data;
  const { mask } = usePrefs();
  const [count, setCount] = useState(10);
  const runs = job?.executions ?? [];
  const errors = runs.filter((e) => e.status === 'FAILED');
  const detected = job && (job.sourceMode === 'REMOTE_AGENT' ? (job.ipVersion === 'IPv6' ? job.remoteAgent?.lastReportedIPv6 : job.remoteAgent?.lastReportedIPv4) : runs.find((e) => e.status !== 'FAILED')?.detectedIp);
  const stats = analytics.data?.jobs.find((j) => j.id === id);

  return (
    <SideDrawer
      isOpen={!!id}
      onClose={onClose}
      title={job?.name ?? 'Job'}
      description={job && <JobStatusLabel job={job} />}
      footer={
        job && (
          <>
            <Button icon={Trash2} onClick={() => actions.askDelete(job)} className="mr-auto">
              Delete
            </Button>
            <Button icon={Pencil} onClick={() => onEdit(job)}>
              Edit
            </Button>
            <Button variant="primary" icon={Play} loading={actions.busy === `run:${job.id}`} onClick={() => actions.run(job)}>
              Run now
            </Button>
          </>
        )
      }
    >
      <QueryView query={query} what="this job">
        {(j) => (
          <>
            {j.lastError && <p className="mb-5 break-words rounded border border-bad/40 bg-bad/10 p-3 text-sm">{mask(j.lastError)}</p>}
            <Details
              items={[
                [
                  j.sourceMode === 'REMOTE_AGENT' ? 'Agent address' : 'Detected address',
                  detected ? (
                    <span key="d" className="flex items-start gap-1">
                      <Private className="min-w-0 break-all">{detected}</Private>
                      <CopyButton value={detected} label="Copy address" sensitive className="-my-2" />
                    </span>
                  ) : (
                    'No data'
                  ),
                ],
                ['DNS target', <Link key="n" href={`/records?record=${encodeURIComponent(j.record.id)}`} className={clsx(textLink, 'break-all')}><Private>{j.record.name}</Private></Link>],
                ['Address in DNS', <Private key="c" className="break-all">{j.record.content}</Private>],
                ['Next run', j.enabled ? <Countdown key="x" to={j.nextExecutionAt} /> : 'Paused'],
              ]}
            />

            <SectionTitle>Last 24 hours</SectionTitle>
            {stats && analytics.data ? (
              <>
                <p className="mb-2 flex flex-wrap gap-x-6 gap-y-1 text-fg-2">
                  <span>{rateSummary(stats)}</span>
                  <span>{stats.total} runs</span>
                  <span>Average {formatMs(stats.avgDurationMs)}</span>
                </p>
                <HistoryBar job={stats} window={analytics.data.window} mask={mask} />
                <div className="mt-2">
                  <HistoryLegend />
                </div>
              </>
            ) : (
              <Skeleton className="h-16" />
            )}

            <SectionTitle>Execution history</SectionTitle>
            {runs.length === 0 ? (
              <p className="text-fg-3">This job has not run yet.</p>
            ) : (
              <>
                <ol className="divide-y rounded border">
                  {runs.slice(0, count).map((e) => (
                    <li key={e.id} className="px-3 py-2.5 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <StatusIndicator tone={RUN[e.status].tone}>{RUN[e.status].label}</StatusIndicator>
                        <span className="text-fg-3">
                          {formatMs(e.durationMs)}, <Time value={e.executedAt} />
                        </span>
                      </div>
                      <p className="mt-1 break-words text-fg-2">{mask(e.message ?? '')}</p>
                    </li>
                  ))}
                </ol>
                {runs.length > count && (
                  <Button size="sm" variant="ghost" className="mt-2" onClick={() => setCount(count + 20)}>
                    Show more
                  </Button>
                )}
              </>
            )}

            {errors.length > 0 && (
              <>
                <SectionTitle>Recent errors</SectionTitle>
                <ul className="space-y-2">
                  {[...new Map(errors.map((e) => [e.message, e])).values()].slice(0, 3).map((e) => (
                    <li key={e.id} className="border-l-2 border-bad pl-3 text-sm">
                      <span className="break-words">{mask(e.message ?? 'Unknown error')}</span>
                      <span className="block text-fg-3">
                        {errors.filter((x) => x.message === e.message).length} times in the last {runs.length} runs, latest <Time value={e.executedAt} />
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <SectionTitle>Configuration</SectionTitle>
            <Details
              items={[
                ['Address source', <Source key="s" job={j} />],
                ['Protocol', `${j.ipVersion} (${j.record.type} record)`],
                ['Interval', formatInterval(j.intervalSeconds)],
                ['Provider', j.record.provider.name],
                ['Job ID', <span key="i" className="break-all font-mono text-sm">{j.id}</span>],
              ]}
            />
            <SectionTitle>Audit log</SectionTitle>
            <RelatedActivity resourceId={j.id} />
          </>
        )}
      </QueryView>
    </SideDrawer>
  );
}
