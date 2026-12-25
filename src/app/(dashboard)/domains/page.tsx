'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Globe, LayoutGrid, List, Plug, Plus, RefreshCw } from 'lucide-react';
import { api, useInvalidate, useJobs, useRecords, useStats, useZones, type Zone } from '@/lib/queries';
import { usePersisted } from '@/lib/use-persisted';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { RelatedActivity, cardGrid } from '@/components/lists';
import { Button, buttonClass } from '@/components/ui/button';
import { DataTable, FilterBar, Segmented } from '@/components/ui/data';
import { Badge, Details, EmptyState, JobStatusLabel, PageHeader, Panel, Private, QueryView, SectionTitle, StatusIndicator, Time, textLink } from '@/components/ui/display';
import { SearchInput, Select } from '@/components/ui/form';
import { SideDrawer } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';

function ZoneStatus({ zone }: { zone: Zone }) {
  if (zone.issues > 0) return <StatusIndicator tone="warn">{zone.issues === 1 ? '1 issue' : `${zone.issues} issues`}</StatusIndicator>;
  if (zone.paused) return <StatusIndicator tone="paused">Paused at Cloudflare</StatusIndicator>;
  if (zone.status !== 'active') return <StatusIndicator tone="waiting">{zone.status.charAt(0).toUpperCase() + zone.status.slice(1)}</StatusIndicator>;
  return <StatusIndicator tone="ok">Active</StatusIndicator>;
}

export default function DomainsPage() {
  const [params, setUrl] = useUrlState();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [view, setView] = usePersisted<'grid' | 'list'>('pulsedns_domains_view', 'grid');
  const status = params.get('status') ?? '';
  const query = useZones();
  const stats = useStats();
  const invalidate = useInvalidate();
  const toast = useToast();
  const sync = useSubmit();
  const zones = query.data ?? [];
  const provider = stats.data?.connectedProviders[0];
  const isConnected = provider?.status === 'CONNECTED' && !provider.isDown;
  const open = zones.find((z) => z.id === params.get('domain'));
  const openZone = (z: Zone) => setUrl({ domain: z.id });

  const shown = zones.filter(
    (z) =>
      z.name.includes(search.trim().toLowerCase()) &&
      (!status || (status === 'issues' ? z.issues > 0 : status === 'managed' ? z.managedRecords > 0 : z.managedRecords === 0))
  );
  const clear = () => {
    setSearch('');
    setUrl({ q: null, status: null });
  };
  const runSync = () =>
    sync.submit(async () => {
      try {
        const data = await api('/api/zones', 'POST');
        toast.success(data.message);
      } catch (err: any) {
        toast.error(err.message);
      }
      await invalidate('zones', 'records', 'providers');
    });
  const syncButton = (
    <Button variant={zones.length ? 'secondary' : 'primary'} icon={RefreshCw} loading={sync.busy} disabled={!provider} onClick={runSync}>
      {sync.busy ? 'Syncing…' : 'Sync from Cloudflare'}
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Domains"
        description={
          query.data && (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {zones.length} {zones.length === 1 ? 'domain' : 'domains'}
              {provider && (
                <StatusIndicator tone={isConnected ? 'ok' : 'bad'}>
                  {provider.name} {isConnected ? 'connected' : 'disconnected'}
                </StatusIndicator>
              )}
            </span>
          )
        }
        actions={syncButton}
      />
      {zones.length > 0 && (
        <FilterBar
          active={status ? 1 : 0}
          onClear={clear}
          search={<SearchInput label="Search domains" value={search} onChange={(q) => { setSearch(q); setUrl({ q }); }} />}
          extra={
            <Segmented
              label="Layout"
              value={view}
              onChange={setView}
              options={[
                { value: 'grid', label: 'Grid', icon: <LayoutGrid className="h-4 w-4" aria-hidden /> },
                { value: 'list', label: 'List', icon: <List className="h-4 w-4" aria-hidden /> },
              ]}
            />
          }
        >
          <Select aria-label="Show" className="md:!w-48" value={status} onChange={(e) => setUrl({ status: e.target.value })}>
            <option value="">All domains</option>
            <option value="issues">With issues</option>
            <option value="managed">With managed records</option>
            <option value="unmanaged">Without managed records</option>
          </Select>
        </FilterBar>
      )}

      <QueryView query={query} what="domains">
        {() =>
          zones.length === 0 ? (
            <Panel>
              {!provider && stats.data ? (
                <EmptyState icon={Plug} title="Connect a DNS provider first" action={<Link href="/integrations?connect=1" className={buttonClass('primary')}>Connect Cloudflare</Link>}>
                  Domains are read from your provider account. PulseDNS supports Cloudflare.
                </EmptyState>
              ) : (
                <EmptyState icon={Globe} title="No domains synced yet" action={syncButton}>
                  Cloudflare is connected. Sync to import its domains and their A and AAAA records. If nothing appears, check that the token may read your zones.
                </EmptyState>
              )}
            </Panel>
          ) : shown.length === 0 ? (
            <Panel>
              <EmptyState icon={Globe} title="No domains match" action={<Button onClick={clear}>Clear filters</Button>} />
            </Panel>
          ) : view === 'list' ? (
            <Panel flush>
              <DataTable
                label="Domains"
                rows={shown}
                onOpen={openZone}
                columns={[
                  {
                    key: 'name', header: 'Domain',
                    cell: (z) => (
                      <button onClick={() => openZone(z)} className="font-medium hover:underline">
                        <Private>{z.name}</Private>
                      </button>
                    ),
                  },
                  { key: 'status', header: 'Status', cell: (z) => <ZoneStatus zone={z} /> },
                  { key: 'records', header: 'Records', cell: (z) => z._count.records },
                  { key: 'managed', header: 'Managed', cell: (z) => z.managedRecords },
                  { key: 'jobs', header: 'Active jobs', cell: (z) => z.activeJobs },
                  { key: 'provider', header: 'Provider', className: 'max-lg:hidden', cell: (z) => z.provider.name },
                  { key: 'sync', header: 'Last synced', cell: (z) => <Time value={z.lastSyncedAt} /> },
                ]}
                card={(z) => (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <button onClick={() => openZone(z)} className="min-w-0 truncate py-1 font-medium">
                        <Private>{z.name}</Private>
                      </button>
                      <ZoneStatus zone={z} />
                    </div>
                    <p className="text-sm text-fg-3">
                      {z._count.records} records, {z.managedRecords} managed, synced <Time value={z.lastSyncedAt} />
                    </p>
                  </>
                )}
              />
            </Panel>
          ) : (
            <ul className={cardGrid}>
              {shown.map((z) => (
                <li key={z.id} className="min-w-0">
                  <button onClick={() => openZone(z)} className="block h-full w-full rounded-lg border bg-surface p-5 text-left transition-colors hover:border-line-strong hover:bg-hover/40">
                    <span className="flex items-start justify-between gap-3">
                      <Private className="min-w-0 break-all text-lg font-medium">{z.name}</Private>
                      <ZoneStatus zone={z} />
                    </span>
                    <span className="text-sm text-fg-3">{z.provider.name}</span>
                    <span className="mt-5 grid grid-cols-3 gap-3">
                      {[
                        [z._count.records, 'records'],
                        [z.managedRecords, 'managed'],
                        [z.activeJobs, z.activeJobs === 1 ? 'active job' : 'active jobs'],
                      ].map(([n, label]) => (
                        <span key={label}>
                          <span className="block text-xl font-semibold tabular-nums">{n}</span>
                          <span className="text-sm text-fg-3">{label}</span>
                        </span>
                      ))}
                    </span>
                    <span className="mt-4 block border-t pt-3 text-sm text-fg-3">
                      Synced <Time value={z.lastSyncedAt} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
      <ZoneDrawer zone={open} onClose={() => setUrl({ domain: null })} />
    </>
  );
}

function ZoneDrawer({ zone, onClose }: { zone?: Zone; onClose: () => void }) {
  const { mask } = usePrefs();
  const records = useRecords(!!zone).data?.filter((r) => r.zone.id === zone?.id) ?? [];
  const jobs = useJobs(!!zone).data?.filter((j) => records.some((r) => r.id === j.recordId)) ?? [];
  return (
    <SideDrawer
      isOpen={!!zone}
      onClose={onClose}
      title={zone ? mask(zone.name) : ''}
      footer={
        zone && (
          <>
            <Link href={`/records?zoneId=${encodeURIComponent(zone.id)}&new=1`} className={buttonClass()}>
              <Plus className="h-4 w-4" aria-hidden />
              Create record
            </Link>
            <Link href={`/records?zoneId=${encodeURIComponent(zone.id)}`} className={buttonClass('primary')}>
              Open all records
            </Link>
          </>
        )
      }
    >
      {zone && (
        <>
          <Details
            items={[
              ['Status', <ZoneStatus key="s" zone={zone} />],
              ['Provider', zone.provider.name],
              ['Cloudflare state', zone.paused ? 'Paused' : zone.status],
              ['Last synced', <Time key="t" value={zone.lastSyncedAt} absolute />],
            ]}
          />
          <SectionTitle>DNS records ({records.length})</SectionTitle>
          {records.length === 0 ? (
            <p className="text-fg-3">This domain has no A or AAAA records.</p>
          ) : (
            <ul className="divide-y rounded border">
              {records.slice(0, 8).map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <Badge>{r.type}</Badge>
                  <Link href={`/records?record=${encodeURIComponent(r.id)}`} className="min-w-0 flex-1 truncate hover:underline">
                    <Private>{r.name}</Private>
                  </Link>
                  <Private className="min-w-0 max-w-[45%] truncate text-fg-3">{r.content}</Private>
                </li>
              ))}
            </ul>
          )}
          <SectionTitle>DDNS jobs ({jobs.length})</SectionTitle>
          {jobs.length === 0 ? (
            <p className="text-fg-3">
              Nothing updates this domain automatically.{' '}
              <Link href="/jobs?new=1" className={textLink}>
                Create a job
              </Link>
            </p>
          ) : (
            <ul className="divide-y rounded border">
              {jobs.map((j) => (
                <li key={j.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <Link href={`/jobs?job=${j.id}`} className="min-w-0 truncate font-medium hover:underline">
                    {j.name}
                  </Link>
                  <JobStatusLabel job={j} />
                </li>
              ))}
            </ul>
          )}
          <SectionTitle>Recent activity</SectionTitle>
          <RelatedActivity search={zone.name} />
        </>
      )}
    </SideDrawer>
  );
}
