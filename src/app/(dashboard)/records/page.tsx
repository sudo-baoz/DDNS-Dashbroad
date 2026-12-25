'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Cloud, CloudOff, Columns3, Download, Ellipsis, Info, ListTree, Pencil, Play, Plus, RefreshCw, Timer, Trash2 } from 'lucide-react';
import { api, useInvalidate, useRecords, useStats, useZones, type DnsRecord } from '@/lib/queries';
import { downloadCsv, formatTtl } from '@/lib/format';
import { usePersisted } from '@/lib/use-persisted';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { RecordDialog, TTLS } from '@/components/forms/RecordForm';
import { RecordIpHistory, RelatedActivity, useJobActions } from '@/components/lists';
import { Button, CopyButton, IconButton, buttonClass } from '@/components/ui/button';
import { DataTable, FilterBar, Pagination, type Column } from '@/components/ui/data';
import { Badge, Details, EmptyState, JobStatusLabel, PageHeader, Panel, Private, QueryView, SectionTitle, StatusIndicator, Time } from '@/components/ui/display';
import { Checkbox, SearchInput, Select } from '@/components/ui/form';
import { ConfirmDialog, DropdownMenu, Modal, SideDrawer } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';

const PAGE_SIZE = 20;
const OPTIONAL = { proxy: 'Proxy', ttl: 'TTL', job: 'Job', updated: 'Last update' };

function Managed({ record: r }: { record: DnsRecord }) {
  if (r.reconcileError) return <StatusIndicator tone="bad">Missing at provider</StatusIndicator>;
  return r.isManaged ? <StatusIndicator tone="ok">Managed</StatusIndicator> : <StatusIndicator tone="neutral">Not managed</StatusIndicator>;
}
const Proxy = ({ on }: { on: boolean }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-fg-2">
    {on ? <Cloud className="h-4 w-4 text-warn-text" aria-hidden /> : <CloudOff className="h-4 w-4 text-fg-3" aria-hidden />}
    {on ? 'Proxied' : 'DNS only'}
  </span>
);

/** TTL, changed in place. Saved at the provider as soon as another value is chosen. */
function InlineTtl({ record: r }: { record: DnsRecord }) {
  const { busy, submit } = useSubmit();
  const invalidate = useInvalidate();
  const toast = useToast();
  if (r.proxied) return <span className="text-fg-2" title="Proxied records always use Auto">Auto</span>;
  return (
    <Select
      aria-label={`TTL of ${r.name}`}
      disabled={busy}
      value={r.ttl}
      className="!h-8 !w-[84px] !border-transparent !bg-transparent !px-2 text-sm hover:!border-control"
      onChange={(e) =>
        submit(async () => {
          try {
            await api('/api/records', 'PATCH', { id: r.id, ttl: Number(e.target.value) });
            toast.success(`TTL of ${r.name} is now ${formatTtl(Number(e.target.value))}.`);
          } catch (err: any) {
            toast.error(err.message);
          }
          await invalidate('records');
        })
      }
    >
      {[...new Set([...TTLS, r.ttl])].sort((a, b) => a - b).map((t) => (
        <option key={t} value={t}>
          {formatTtl(t)}
        </option>
      ))}
    </Select>
  );
}

type BulkResult = { id: string; name: string; ok: boolean; error?: string }[];

export default function RecordsPage() {
  const [params, setUrl] = useUrlState();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [sort, setSort] = useState({ key: 'name', desc: false });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hiddenColumns, setHiddenColumns] = usePersisted<string>('pulsedns_records_hidden', '');
  const [dialog, setDialog] = useState<{ record?: DnsRecord; zoneId?: string; key: number } | null>(null);
  const [toRemove, setToRemove] = useState<DnsRecord | null>(null);
  const [alsoDelete, setAlsoDelete] = useState(false);
  const [confirm, setConfirm] = useState<'enable' | 'disable' | null>(null);
  const [results, setResults] = useState<BulkResult | null>(null);
  const query = useRecords();
  const zones = useZones();
  const provider = useStats().data?.connectedProviders[0];
  const { mask, isPrivate } = usePrefs();
  const toast = useToast();
  const invalidate = useInvalidate();
  const work = useSubmit();
  const jobs = useJobActions();
  const [zoneId, type, managed] = [params.get('zoneId') ?? '', params.get('type') ?? '', params.get('managed') ?? ''];
  const isNew = params.get('new');

  useEffect(() => {
    if (!isNew) return;
    setDialog({ key: Date.now(), zoneId: zoneId || undefined });
    setUrl({ new: null });
  }, [isNew, zoneId, setUrl]);

  const columns: Column<DnsRecord>[] = [
    {
      key: 'name', header: 'Name', sort: (r) => r.name, className: 'max-w-[280px]',
      cell: (r) => (
        <button onClick={() => setUrl({ record: r.id })} title={mask(r.name)} className="block max-w-full truncate text-left font-medium hover:underline">
          <Private>{r.name}</Private>
        </button>
      ),
    },
    { key: 'type', header: 'Type', sort: (r) => r.type, cell: (r) => <Badge>{r.type}</Badge> },
    {
      key: 'content', header: 'Address', sort: (r) => r.content, className: 'max-w-[240px]',
      cell: (r) => (
        <span className="group flex items-center gap-1" title={mask(r.content)}>
          <Private className="min-w-0 truncate">{r.content}</Private>
          <CopyButton value={r.content} label={`Copy address of ${r.name}`} sensitive className="!h-7 !w-7 shrink-0" />
        </span>
      ),
    },
    { key: 'proxy', header: 'Proxy', className: 'max-xl:hidden', sort: (r) => Number(r.proxied), cell: (r) => <Proxy on={r.proxied} /> },
    { key: 'ttl', header: 'TTL', className: 'max-lg:hidden', sort: (r) => r.ttl, cell: (r) => <InlineTtl record={r} /> },
    { key: 'managed', header: 'Status', sort: (r) => (r.reconcileError ? 0 : r.isManaged ? 1 : 2), cell: (r) => <Managed record={r} /> },
    {
      key: 'job', header: 'Job', className: 'max-2xl:hidden max-w-[200px]',
      cell: (r) => (r.jobs[0] ? <Link href={`/jobs?job=${r.jobs[0].id}`} className="block truncate hover:underline">{r.jobs[0].name}</Link> : <span className="text-fg-3">None</span>),
    },
    { key: 'updated', header: 'Last update', className: 'max-xl:hidden', sort: (r) => r.lastUpdatedAt ?? '', cell: (r) => <Time value={r.lastUpdatedAt} fallback="Not by PulseDNS" /> },
    { key: 'actions', header: 'Actions', className: 'w-px text-right', cell: (r) => rowActions(r) },
  ];
  const visible = columns.filter((c) => !hiddenColumns.split(',').includes(c.key));

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const by = columns.find((c) => c.key === sort.key)?.sort ?? ((r: DnsRecord) => r.name);
    return (query.data ?? [])
      .filter(
        (r) =>
          `${r.name} ${r.content}`.toLowerCase().includes(needle) &&
          (!zoneId || r.zone.id === zoneId) &&
          (!type || r.type === type) &&
          (!managed || (managed === 'missing' ? !!r.reconcileError : r.isManaged === (managed === 'yes')))
      )
      .sort((a, b) => {
        const [x, y] = [by(a), by(b)];
        return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * (sort.desc ? -1 : 1);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- columns only change with these
  }, [query.data, search, zoneId, type, managed, sort]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, totalPages);
  const rows = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  // A selected record that a filter hides, or that is gone, must not be changed unseen
  const picked = filtered.filter((r) => selected.has(r.id));
  const open = query.data?.find((r) => r.id === params.get('record'));
  const activeFilters = [zoneId, type, managed].filter(Boolean).length;

  const filter = (patch: Record<string, string | null>) => {
    setPage(1);
    setUrl(patch);
  };
  const clear = () => {
    setSearch('');
    filter({ q: null, zoneId: null, type: null, managed: null });
  };
  const edit = (record?: DnsRecord) => setDialog({ record, zoneId: zoneId || undefined, key: Date.now() });
  const refresh = (list: DnsRecord[]) =>
    work.submit(async () => {
      try {
        const { results } = await api<{ results: BulkResult }>('/api/records/refresh', 'POST', { ids: list.map((r) => r.id) });
        finish(results, 'refreshed from Cloudflare');
      } catch (err: any) {
        toast.error(err.message);
      }
      await invalidate('records');
    });
  const setManaged = (isManaged: boolean) =>
    work.submit(async () => {
      const results: BulkResult = [];
      for (const r of picked) {
        try {
          await api('/api/records', 'PATCH', { id: r.id, isManaged });
          results.push({ id: r.id, name: r.name, ok: true });
        } catch (err: any) {
          results.push({ id: r.id, name: r.name, ok: false, error: err.message });
        }
      }
      setConfirm(null);
      finish(results, isManaged ? 'now managed' : 'no longer managed');
      await invalidate('records', 'zones');
    });
  const finish = (all: BulkResult, verb: string) => {
    const ok = all.filter((r) => r.ok).length;
    if (ok === all.length) {
      toast.success(`${ok} ${ok === 1 ? 'record' : 'records'} ${verb}.`);
    } else setResults(all);
    setSelected(new Set(all.filter((r) => !r.ok).map((r) => r.id))); // ready to try again
  };
  const exportCsv = () =>
    downloadCsv(
      'pulsedns-records',
      picked.map((r) => ({
        name: mask(r.name), type: r.type, content: mask(r.content), proxied: r.proxied, ttl: r.ttl, managed: r.isManaged, domain: mask(r.zone.name), last_update: r.lastUpdatedAt,
      }))
    );

  function rowActions(r: DnsRecord) {
    const job = r.jobs[0];
    return (
      <span className="flex justify-end">
        <IconButton icon={Pencil} label={`Edit ${r.name}`} onClick={() => edit(r)} />
        <DropdownMenu
          label={`Actions for ${r.name}`}
          trigger={(p) => <IconButton icon={Ellipsis} label={`More actions for ${r.name}`} {...p} />}
          items={[
            { label: 'Details', icon: Info, onSelect: () => setUrl({ record: r.id }) },
            job ? { label: 'Run job now', icon: Play, onSelect: () => jobs.run(job) } : { label: 'Create job', icon: Timer, href: `/jobs?new=1&recordId=${encodeURIComponent(r.id)}` },
            { label: 'Refresh from Cloudflare', icon: RefreshCw, onSelect: () => refresh([r]) },
            { label: 'Remove', icon: Trash2, tone: 'danger', onSelect: () => { setAlsoDelete(false); setToRemove(r); } },
          ]}
        />
      </span>
    );
  }

  return (
    <>
      <PageHeader
        title="DNS records"
        description="A and AAAA records from your domains. Managed records are kept up to date by jobs."
        actions={
          <Button variant="primary" icon={Plus} disabled={!zones.data?.length} onClick={() => edit()}>
            Create record
          </Button>
        }
      />
      <QueryView query={query} what="DNS records">
        {(all) =>
          all.length === 0 ? (
            <Panel>
              <EmptyState
                icon={ListTree}
                title={provider ? 'No A or AAAA records yet' : 'Connect a DNS provider first'}
                action={<Link href={provider ? '/domains' : '/integrations?connect=1'} className={buttonClass('primary')}>{provider ? 'Sync domains' : 'Connect Cloudflare'}</Link>}
              >
                {provider ? 'Sync your domains to import existing records, or create a new one.' : 'Records are imported when Cloudflare is connected.'}
              </EmptyState>
            </Panel>
          ) : (
            <div className="space-y-4">
              <FilterBar
                active={activeFilters}
                onClear={clear}
                search={<SearchInput label="Search name or address" value={search} onChange={(q) => { setSearch(q); filter({ q }); }} />}
                extra={
                  <span className="hidden md:block">
                    <DropdownMenu
                      label="Visible columns"
                      trigger={(p) => <Button icon={Columns3} {...p}>Columns</Button>}
                      items={Object.entries(OPTIONAL).map(([key, label]) => {
                        const hidden = hiddenColumns.split(',').filter(Boolean);
                        const isShown = !hidden.includes(key);
                        return { label, checked: isShown, onSelect: () => setHiddenColumns((isShown ? [...hidden, key] : hidden.filter((k) => k !== key)).join(',')) };
                      })}
                    />
                  </span>
                }
              >
                <Select aria-label="Domain" className="md:!w-44" value={zoneId} onChange={(e) => filter({ zoneId: e.target.value })}>
                  <option value="">All domains</option>
                  {zones.data?.map((z) => (
                    <option key={z.id} value={z.id}>
                      {mask(z.name)}
                    </option>
                  ))}
                </Select>
                <Select aria-label="Type" className="md:!w-36" value={type} onChange={(e) => filter({ type: e.target.value })}>
                  <option value="">All types</option>
                  <option value="A">A (IPv4)</option>
                  <option value="AAAA">AAAA (IPv6)</option>
                </Select>
                <Select aria-label="Status" className="md:!w-40" value={managed} onChange={(e) => filter({ managed: e.target.value })}>
                  <option value="">Any status</option>
                  <option value="yes">Managed</option>
                  <option value="no">Not managed</option>
                  <option value="missing">Missing at provider</option>
                </Select>
              </FilterBar>

              {picked.length > 0 && (
                <div role="region" aria-label="Selected records" className="sticky top-[calc(var(--header-height)+8px)] z-10 flex flex-wrap items-center gap-2 rounded-lg border border-primary/50 bg-raised px-4 py-2 shadow-overlay">
                  <span className="mr-auto font-medium" role="status">
                    {picked.length} selected
                  </span>
                  <Button size="sm" onClick={() => setConfirm('enable')}>Manage</Button>
                  <Button size="sm" onClick={() => setConfirm('disable')}>Stop managing</Button>
                  <Button size="sm" icon={RefreshCw} loading={work.busy && !confirm} onClick={() => refresh(picked)}>Refresh</Button>
                  <Button size="sm" icon={Download} onClick={exportCsv} title={isPrivate ? 'Addresses are masked in privacy mode' : undefined}>Export CSV</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
                </div>
              )}

              <Panel flush>
                {filtered.length === 0 ? (
                  <EmptyState icon={ListTree} title="No records match" action={<Button onClick={clear}>Clear filters</Button>} />
                ) : (
                  <>
                    <DataTable
                      label="DNS records"
                      rows={rows}
                      columns={visible}
                      sort={sort}
                      onSort={(key) => setSort({ key, desc: sort.key === key && !sort.desc })}
                      selected={selected}
                      onSelect={setSelected}
                      rowName={(r) => `${mask(r.name)} (${r.type})`}
                      onOpen={(r) => setUrl({ record: r.id })}
                      card={(r) => (
                        <>
                          <div className="flex items-start gap-2">
                            <button onClick={() => setUrl({ record: r.id })} className="min-w-0 flex-1 break-all text-left font-medium">
                              <Private>{r.name}</Private>
                            </button>
                            <Badge className="mt-0.5">{r.type}</Badge>
                          </div>
                          <Private className="block break-all text-sm text-fg-2">{r.content}</Private>
                          <div className="-mb-1 flex items-center justify-between">
                            <Managed record={r} />
                            {rowActions(r)}
                          </div>
                        </>
                      )}
                    />
                    <Pagination page={current} totalPages={totalPages} total={filtered.length} noun={filtered.length === 1 ? 'record' : 'records'} onPage={setPage} />
                  </>
                )}
              </Panel>
            </div>
          )
        }
      </QueryView>

      <RecordDrawer record={open} onClose={() => setUrl({ record: null })} onEdit={(r) => { setUrl({ record: null }); edit(r); }} onRun={(j) => jobs.run(j)} busy={jobs.busy} />
      <RecordDialog state={dialog} onClose={() => setDialog(null)} />

      <ConfirmDialog
        isOpen={!!toRemove}
        onClose={() => setToRemove(null)}
        isLoading={work.busy}
        isDestructive
        title="Remove this record?"
        confirmLabel={alsoDelete ? 'Remove and delete' : 'Remove'}
        message={
          <>
            <Private className="break-all font-medium text-fg">{toRemove?.name ?? ''}</Private> is removed from PulseDNS{toRemove?.jobs.length ? ', and so are its jobs and their history' : ''}. The next sync imports it again unless it is also deleted at Cloudflare.
          </>
        }
        onConfirm={() =>
          toRemove &&
          work.submit(async () => {
            try {
              await api(`/api/records?id=${encodeURIComponent(toRemove.id)}&deleteFromProvider=${alsoDelete}`, 'DELETE');
              toast.success(`${toRemove.name} was removed${alsoDelete ? ' and deleted at Cloudflare' : ''}.`);
              setToRemove(null);
              setUrl({ record: null });
            } catch (err: any) {
              toast.error(err.message);
            }
            await invalidate('records', 'jobs', 'zones');
          })
        }
      >
        <Checkbox label="Also delete it at Cloudflare" hint="The name stops resolving. This cannot be undone." checked={alsoDelete} onChange={(e) => setAlsoDelete(e.target.checked)} />
      </ConfirmDialog>

      <ConfirmDialog
        isOpen={!!confirm}
        onClose={() => setConfirm(null)}
        isLoading={work.busy}
        onConfirm={() => setManaged(confirm === 'enable')}
        title={confirm === 'enable' ? `Manage ${picked.length} records?` : `Stop managing ${picked.length} records?`}
        message={
          confirm === 'enable'
            ? 'PulseDNS compares them with the provider and flags missing ones. Addresses only change through a job.'
            : 'PulseDNS stops checking them against the provider. Jobs that update these records keep running.'
        }
        confirmLabel={confirm === 'enable' ? 'Manage records' : 'Stop managing'}
      />

      <Modal
        isOpen={!!results}
        onClose={() => setResults(null)}
        size="small"
        title={`${results?.filter((r) => r.ok).length} of ${results?.length} records succeeded`}
        description="The records that failed were not changed and stay selected."
        footer={<Button variant="primary" onClick={() => setResults(null)}>Done</Button>}
      >
        <ul className="max-h-60 divide-y overflow-y-auto rounded border" tabIndex={0} aria-label="Results">
          {results?.filter((r) => !r.ok).concat(results.filter((r) => r.ok)).map((r, i) => (
            <li key={i} className="px-3 py-2 text-sm">
              <StatusIndicator tone={r.ok ? 'ok' : 'bad'} className="!whitespace-normal break-all">{mask(r.name)}</StatusIndicator>
              {r.error && <p className="break-words pl-[22px] text-fg-2">{mask(r.error)}</p>}
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}

function RecordDrawer({ record: r, onClose, onEdit, onRun, busy }: { record?: DnsRecord; onClose: () => void; onEdit: (r: DnsRecord) => void; onRun: (job: { id: string; name: string }) => void; busy: string | null }) {
  const { mask } = usePrefs();
  const job = r?.jobs[0];
  return (
    <SideDrawer
      isOpen={!!r}
      onClose={onClose}
      title={r ? mask(r.name) : ''}
      footer={
        r && (
          <>
            {job ? (
              <Button icon={Play} loading={busy === `run:${job.id}`} onClick={() => onRun(job)}>
                Run job now
              </Button>
            ) : (
              <Link href={`/jobs?new=1&recordId=${encodeURIComponent(r.id)}`} className={buttonClass()}>
                Create job
              </Link>
            )}
            <Button variant="primary" icon={Pencil} onClick={() => onEdit(r)}>
              Edit record
            </Button>
          </>
        )
      }
    >
      {r && (
        <>
          <Details
            items={[
              ['Status', <Managed key="m" record={r} />],
              ['Type', `${r.type}, ${r.type === 'A' ? 'IPv4' : 'IPv6'}`],
              [
                'Address',
                <span key="c" className="flex items-start gap-1">
                  <Private className="min-w-0 break-all">{r.content}</Private>
                  <CopyButton value={r.content} label="Copy address" sensitive className="-my-2" />
                </span>,
              ],
              ['Last detected', r.lastDetectedIp ? <Private key="d" className="break-all">{r.lastDetectedIp}</Private> : 'No data'],
              ['Proxy', <Proxy key="p" on={r.proxied} />],
              ['TTL', formatTtl(r.ttl)],
              ['Domain', <Private key="z">{r.zone.name}</Private>],
              ['Last update', <Time key="u" value={r.lastUpdatedAt} absolute fallback="Not by PulseDNS" />],
            ]}
          />
          {r.reconcileError && <p className="mt-4 rounded border border-bad/40 bg-bad/10 p-3 text-sm">{mask(r.reconcileError)}</p>}
          <SectionTitle>Jobs</SectionTitle>
          {r.jobs.length === 0 ? (
            <p className="text-fg-3">No job updates this record.</p>
          ) : (
            <ul className="divide-y rounded border">
              {r.jobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <Link href={`/jobs?job=${j.id}`} className="min-w-0 truncate font-medium hover:underline">
                    {j.name}
                  </Link>
                  <JobStatusLabel job={j} />
                </li>
              ))}
            </ul>
          )}
          <SectionTitle>IP history</SectionTitle>
          <RecordIpHistory recordId={r.id} />
          <SectionTitle>Recent activity</SectionTitle>
          <RelatedActivity resourceId={r.id} />
        </>
      )}
    </SideDrawer>
  );
}
