'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlignJustify, ArrowUp, Download, GitCommitVertical, History, Pause, Play, Table2 } from 'lucide-react';
import clsx from 'clsx';
import { activityUrl, api, useActivity, useAgents, useJobs, useRecords, type Log, type LogPage } from '@/lib/queries';
import { EVENT_TYPES, downloadCsv, eventHref, eventLabel } from '@/lib/format';
import { usePersisted } from '@/lib/use-persisted';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { logText } from '@/components/lists';
import { Button, CopyButton, buttonClass } from '@/components/ui/button';
import { DataTable, DateRangePicker, FilterBar, Pagination, Segmented } from '@/components/ui/data';
import { Badge, Details, EmptyState, PageHeader, Panel, Private, QueryView, SectionTitle, StatusIcon, StatusIndicator, Time, severityLabel, severityTone, useFormatDate } from '@/components/ui/display';
import { SearchInput, Select } from '@/components/ui/form';
import { SideDrawer } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';

const EXPORT_MAX = 2000;
const RANGE_MS: Record<string, number> = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 };
type View = 'table' | 'timeline' | 'compact';

const Severity = ({ log }: { log: Log }) => <StatusIndicator tone={severityTone(log.severity)}>{severityLabel(log.severity)}</StatusIndicator>;

export default function ActivityPage() {
  const [params, setUrl] = useUrlState();
  const get = (key: string) => params.get(key) ?? '';
  const [search, setSearch] = useState(get('q'));
  const [view, setView] = usePersisted<View>('pulsedns_activity_view', 'table');
  const [isPaused, setPaused] = useState(false);
  const [clicked, setClicked] = useState<Log | null>(null);
  const { mask } = usePrefs();
  const toast = useToast();
  const exporting = useSubmit();
  const page = Number(get('page')) || 1;
  const [range, from, to] = [get('range'), params.get('from'), params.get('to')];
  const filters = { search: get('q'), severity: get('severity'), action: get('action'), resourceId: get('resourceId') };

  // The start of "last 24 hours" is fixed when it is chosen; a moving start would be a new query every second
  const since = useMemo(() => (range ? new Date(Date.now() - RANGE_MS[range]).toISOString() : from), [range, from]);
  const criteria = { ...filters, from: since, to };
  const key = JSON.stringify(criteria);

  // Later pages, and the first page while paused, stay exactly as they were loaded
  const isLive = !isPaused && page === 1;
  const query = useActivity({ ...criteria, page, limit: 25 }, { isLive });
  const newest = useActivity({ ...criteria, page: 1, limit: 5 }, { enabled: !isLive });
  const [baseline, setBaseline] = useState<{ key: string; total: number } | null>(null);
  useEffect(() => {
    if (isLive && query.data && !query.isPlaceholderData) setBaseline({ key, total: query.data.pagination.total });
  }, [isLive, key, query.data, query.isPlaceholderData]);
  const fresh = !isLive && baseline?.key === key && newest.data ? Math.max(0, newest.data.pagination.total - baseline.total) : 0;

  // Search as you type, without a request per key
  const latestSearch = useRef(search);
  latestSearch.current = search;
  useEffect(() => {
    if (search === get('q')) return;
    const timer = setTimeout(() => setUrl({ q: latestSearch.current, page: null }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to typing only
  }, [search]);

  // A link can point at one event that is not on this page
  const eventId = get('event');
  const linked = useActivity({ id: eventId }, { enabled: !!eventId, isLive: false });
  const shown = !eventId ? null : clicked?.id === eventId ? clicked : linked.data?.logs.find((l) => l.id === eventId) ?? null;
  const setOpen = (log: Log) => {
    setClicked(log);
    setUrl({ event: log.id });
  };
  const close = () => {
    setUrl({ event: null });
  };

  const resources = [
    { group: 'Jobs', items: useJobs().data ?? [] },
    { group: 'Agents', items: useAgents().data ?? [] },
    { group: 'Records', items: useRecords().data ?? [] },
  ];
  const filter = (patch: Record<string, string | null>) => setUrl({ ...patch, page: null });
  const clear = () => {
    setSearch('');
    filter({ q: null, severity: null, action: null, resourceId: null, range: null, from: null, to: null });
  };
  const toLatest = () => {
    setPaused(false);
    setUrl({ page: null });
    query.refetch();
    window.scrollTo({ top: 0 });
  };
  const exportCsv = () =>
    exporting.submit(async () => {
      try {
        const all: Log[] = [];
        for (let p = 1; all.length < EXPORT_MAX; p++) {
          const { logs, pagination } = await api<LogPage>(activityUrl({ ...criteria, to: to ?? new Date().toISOString(), page: p, limit: 100 }));
          all.push(...logs);
          if (p >= pagination.totalPages) break;
        }
        downloadCsv('pulsedns-activity', all.map((l) => ({ time: l.createdAt, severity: l.severity, event: l.action, description: mask(l.description), details: mask(l.metadata ?? '') })));
        toast.success(`Exported ${all.length.toLocaleString('en')} events${all.length >= EXPORT_MAX ? ', the newest ones' : ''}.`);
      } catch (err: any) {
        toast.error(err.message);
      }
    });

  return (
    <>
      <PageHeader
        title="Activity & logs"
        description="Address changes, DNS updates, and every change made in PulseDNS."
        actions={
          <>
            <Button icon={isPaused ? Play : Pause} aria-pressed={isPaused} onClick={() => (isPaused ? toLatest() : setPaused(true))}>
              {isPaused ? 'Resume live updates' : 'Pause live updates'}
            </Button>
            <Button icon={Download} loading={exporting.busy} disabled={!query.data?.logs.length} onClick={exportCsv}>
              Export CSV
            </Button>
          </>
        }
      />
      <div className="space-y-4">
        <FilterBar
          active={[filters.severity, filters.action, filters.resourceId, range || from].filter(Boolean).length}
          onClear={clear}
          search={<SearchInput label="Search events" value={search} onChange={setSearch} />}
          extra={
            <Segmented<View>
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'table', label: 'Table', icon: <Table2 className="h-4 w-4" aria-hidden /> },
                { value: 'timeline', label: 'Timeline', icon: <GitCommitVertical className="h-4 w-4" aria-hidden /> },
                { value: 'compact', label: 'Compact', icon: <AlignJustify className="h-4 w-4" aria-hidden /> },
              ]}
            />
          }
        >
          <DateRangePicker anyTime value={{ range, from, to }} onChange={(r) => filter({ range: r.range, from: r.from, to: r.to })} />
          <Select aria-label="Severity" className="md:!w-36" value={filters.severity} onChange={(e) => filter({ severity: e.target.value })}>
            <option value="">Any severity</option>
            {['ERROR', 'WARN', 'SUCCESS', 'INFO'].map((s) => (
              <option key={s} value={s}>
                {severityLabel(s)}
              </option>
            ))}
          </Select>
          <Select aria-label="Event type" className="md:!w-44" value={filters.action} onChange={(e) => filter({ action: e.target.value })}>
            <option value="">All event types</option>
            {EVENT_TYPES.map((a) => (
              <option key={a} value={a}>
                {eventLabel(a)}
              </option>
            ))}
          </Select>
          <Select aria-label="Resource" className="md:!w-44" value={filters.resourceId} onChange={(e) => filter({ resourceId: e.target.value })}>
            <option value="">All resources</option>
            {resources.map(
              ({ group, items }) =>
                items.length > 0 && (
                  <optgroup key={group} label={group}>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {mask(i.name)}
                      </option>
                    ))}
                  </optgroup>
                )
            )}
          </Select>
        </FilterBar>

        <div aria-live="polite">
          {fresh > 0 && (
            <Button size="sm" icon={ArrowUp} onClick={toLatest} className="!border-primary/60">
              {fresh} new {fresh === 1 ? 'event' : 'events'}, show latest
            </Button>
          )}
        </div>

        <Panel flush>
          <QueryView query={query} what="activity">
            {({ logs, pagination }) =>
              logs.length === 0 ? (
                pagination.total === 0 && !Object.values(criteria).some(Boolean) ? (
                  <EmptyState icon={History} title="No events yet">
                    Connecting a provider, creating jobs and DNS updates are recorded here.
                  </EmptyState>
                ) : (
                  <EmptyState icon={History} title="No events match" action={<Button onClick={clear}>Clear filters</Button>} />
                )
              ) : (
                <div className={clsx('transition-opacity', query.isPlaceholderData && 'opacity-50')}>
                  {view === 'table' && (
                    <DataTable
                      label="Events"
                      rows={logs}
                      onOpen={setOpen}
                      columns={[
                        { key: 'severity', header: 'Severity', className: 'w-px', cell: (l) => <Severity log={l} /> },
                        { key: 'action', header: 'Event', className: 'w-px whitespace-nowrap', cell: (l) => <span className="text-fg-2">{eventLabel(l.action)}</span> },
                        {
                          key: 'description', header: 'Description',
                          cell: (l) => (
                            <button onClick={() => setOpen(l)} className="line-clamp-2 break-words text-left hover:underline">
                              <Private mono={false}>{l.description}</Private>
                            </button>
                          ),
                        },
                        { key: 'time', header: 'Time', className: 'w-px whitespace-nowrap', cell: (l) => <Time value={l.createdAt} /> },
                      ]}
                      card={(l) => (
                        <button onClick={() => setOpen(l)} className="block w-full text-left">
                          <span className="flex items-center justify-between gap-3">
                            <Severity log={l} />
                            <span className="text-xs text-fg-3">
                              <Time value={l.createdAt} />
                            </span>
                          </span>
                          <Private mono={false} className="mt-1 line-clamp-3 break-words">{l.description}</Private>
                          <span className="mt-0.5 block text-sm text-fg-3">{eventLabel(l.action)}</span>
                        </button>
                      )}
                    />
                  )}
                  {view === 'timeline' && <Timeline logs={logs} onOpen={setOpen} />}
                  {view === 'compact' && <Compact logs={logs} onOpen={setOpen} />}
                  <Pagination page={pagination.page} totalPages={pagination.totalPages} total={pagination.total} noun={pagination.total === 1 ? 'event' : 'events'} onPage={(p) => setUrl({ page: p > 1 ? String(p) : null })} />
                </div>
              )
            }
          </QueryView>
        </Panel>
      </div>

      <SideDrawer
        isOpen={!!shown}
        onClose={close}
        title={shown ? eventLabel(shown.action) : ''}
        description={shown && <Severity log={shown} />}
        footer={
          shown && (
            <>
              <CopyButton value={logText(shown, mask)} label="Copy event details" />
              {eventHref(shown) && (
                <Link href={eventHref(shown) as string} className={buttonClass('primary')}>
                  Open related item
                </Link>
              )}
            </>
          )
        }
      >
        {shown && <EventDetails log={shown} />}
      </SideDrawer>
    </>
  );
}

function Timeline({ logs, onOpen }: { logs: Log[]; onOpen: (log: Log) => void }) {
  const format = useFormatDate();
  const day = (l: Log) => format(l.createdAt, { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <ol className="px-4 py-4 sm:px-5">
      {logs.map((l, i) => (
        <React.Fragment key={l.id}>
          {(i === 0 || day(l) !== day(logs[i - 1])) && <li className="pb-3 pt-2 text-sm font-semibold first:pt-0">{day(l)}</li>}
          <li className="relative grid grid-cols-[44px_18px_1fr] gap-x-3 pb-5 text-sm last:pb-0 before:absolute before:bottom-0 before:left-[64px] before:top-6 before:w-px before:bg-line-strong last:before:hidden">
            <span className="font-mono text-xs leading-5 text-fg-3">{format(l.createdAt, { hour: '2-digit', minute: '2-digit' })}</span>
            <StatusIcon tone={severityTone(l.severity)} className="mt-px" />
            <button onClick={() => onOpen(l)} className="min-w-0 text-left hover:underline">
              <span className="sr-only">{severityLabel(l.severity)}: </span>
              <Private mono={false} className="break-words">{l.description}</Private>
              <span className="block text-fg-3">{eventLabel(l.action)}</span>
            </button>
          </li>
        </React.Fragment>
      ))}
    </ol>
  );
}

function Compact({ logs, onOpen }: { logs: Log[]; onOpen: (log: Log) => void }) {
  const format = useFormatDate();
  return (
    <ul className="py-1 font-mono text-xs">
      {logs.map((l) => (
        <li key={l.id}>
          <button onClick={() => onOpen(l)} className="flex min-h-[28px] w-full flex-wrap items-center gap-x-3 px-4 py-1 text-left hover:bg-hover/60 sm:flex-nowrap sm:px-5">
            <span className="text-fg-3">{format(l.createdAt, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            <span className={clsx('w-[4.5rem]', { ERROR: 'text-bad-text', WARN: 'text-warn-text', SUCCESS: 'text-ok-text' }[l.severity as string] ?? 'text-fg-2')}>{severityLabel(l.severity)}</span>
            <Private className="min-w-0 basis-full break-words sm:flex-1 sm:basis-0 sm:truncate">{l.description}</Private>
          </button>
        </li>
      ))}
    </ul>
  );
}

function EventDetails({ log }: { log: Log }) {
  const { mask } = usePrefs();
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(log.metadata || '{}') ?? {};
  } catch {
    metadata = { raw: log.metadata };
  }
  const entries = Object.entries(metadata);
  return (
    <>
      <p className="mb-5 break-words text-lg">{mask(log.description)}</p>
      <Details
        items={[
          ['Time', <Time key="t" value={log.createdAt} absolute />],
          ['Event type', <Badge key="a">{log.action}</Badge>],
          ['Event ID', <span key="i" className="break-all font-mono text-sm">{log.id}</span>],
        ]}
      />
      {entries.length > 0 && (
        <>
          <SectionTitle>Details</SectionTitle>
          <Details items={entries.map(([k, v]) => [k, <span key={k} className="break-all font-mono text-sm">{mask(v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>])} />
        </>
      )}
    </>
  );
}
