'use client';

import React, { useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { useIpDetection, useIpHistory, type IpChange, type Stats } from '@/lib/queries';
import { formatMs } from '@/lib/format';
import { CopyButton, IconButton } from '../ui/button';
import { SideDrawer } from '../ui/overlay';
import { Badge, EmptyState, ErrorState, Panel, Private, QueryView, Skeleton, StatusIndicator, Time } from '../ui/display';
import { Segmented } from '../ui/data';

function Family({ version, ip, service, latency, error, change }: { version: string; ip: string | null; service?: string; latency?: number; error?: string; change: IpChange }) {
  return (
    <div className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm text-fg-3">{version}</h3>
        {ip ? <StatusIndicator tone="ok">Detected</StatusIndicator> : <StatusIndicator tone="neutral">Not available</StatusIndicator>}
      </div>
      {ip ? (
        <div className="flex items-center gap-1">
          <Private className="min-w-0 break-all text-lg font-medium sm:text-xl">{ip}</Private>
          <CopyButton value={ip} label={`Copy ${version} address`} sensitive />
        </div>
      ) : (
        <p className="mt-1 text-fg-2">{error ? `No public ${version} address was found.` : 'No data'}</p>
      )}
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-fg-3">Previous</dt>
        <dd className="min-w-0 break-all text-right">{change?.oldIp ? <Private>{change.oldIp}</Private> : 'No data'}</dd>
        <dt className="text-fg-3">Last changed</dt>
        <dd className="text-right">{change ? <Time value={change.changedAt} /> : 'No data'}</dd>
        {ip && (
          <>
            <dt className="text-fg-3">Source</dt>
            <dd className="min-w-0 truncate text-right">
              {service?.replace(/^https?:\/\//, '').replace(/\/.*/, '')}
              {latency !== undefined && `, ${formatMs(latency)}`}
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

export function PublicIp({ stats }: { stats: Stats }) {
  const query = useIpDetection();
  const [isHistoryOpen, setHistoryOpen] = useState(false);
  const { data } = query;
  return (
    <Panel
      title="Public address"
      description={data ? <>Detected <Time value={data.timestamp} /></> : 'As seen from this server'}
      actions={
        <span className="flex">
          <IconButton icon={History} label="IP history" onClick={() => setHistoryOpen(true)} />
          <IconButton icon={RefreshCw} label="Detect again" loading={query.isFetching} onClick={() => query.refetch()} />
        </span>
      }
    >
      <QueryView
        query={query}
        what="the public address"
        loading={
          <div role="status" className="space-y-4">
            <span className="sr-only">Detecting the public address</span>
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-16" />
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-16" />
          </div>
        }
      >
        {(ip) => (
          <div className="divide-y">
            <Family version="IPv4" ip={ip.ipv4} service={ip.ipv4Service} latency={ip.ipv4LatencyMs} error={ip.ipv4Error} change={stats.serverIpChanges.IPv4} />
            <Family version="IPv6" ip={ip.ipv6} service={ip.ipv6Service} latency={ip.ipv6LatencyMs} error={ip.ipv6Error} change={stats.serverIpChanges.IPv6} />
          </div>
        )}
      </QueryView>
      <IpHistoryDrawer isOpen={isHistoryOpen} onClose={() => setHistoryOpen(false)} />
    </Panel>
  );
}

const SOURCES: Record<string, string> = { SERVER_IP: 'This server', REMOTE_AGENT: 'Remote agent', MANUAL: 'Manual' };

function IpHistoryDrawer({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [source, setSource] = useState<'' | 'SERVER_IP' | 'REMOTE_AGENT'>('');
  const { data, error, refetch } = useIpHistory({ source, limit: '100' }, isOpen);
  return (
    <SideDrawer isOpen={isOpen} onClose={onClose} title="IP history" description="Every address change written to DNS, newest first">
      <Segmented
        label="Source"
        value={source}
        onChange={setSource}
        options={[
          { value: '', label: 'All' },
          { value: 'SERVER_IP', label: 'This server' },
          { value: 'REMOTE_AGENT', label: 'Agents' },
        ]}
      />
      {!data && error ? (
        <ErrorState what="IP history" error={error} onRetry={refetch} />
      ) : data?.length === 0 ? (
        <EmptyState icon={History} title="No address changes yet">
          A change appears here when a job writes a new address to DNS.
        </EmptyState>
      ) : (
        <ol className="mt-4 divide-y">
          {data?.map((h) => (
            <li key={h.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <Private className="min-w-0 break-all font-medium">{h.newIp}</Private>
                <Badge>{SOURCES[h.source] ?? h.source}</Badge>
              </div>
              <p className="mt-0.5 break-all text-sm text-fg-2">
                {h.oldIp ? <>was <Private>{h.oldIp}</Private></> : 'first address'}, on <Private>{h.record.name}</Private>
              </p>
              <p className="mt-0.5 text-xs text-fg-3">
                <Time value={h.changedAt} absolute />
              </p>
            </li>
          )) ?? <Skeleton className="h-40" />}
        </ol>
      )}
    </SideDrawer>
  );
}
