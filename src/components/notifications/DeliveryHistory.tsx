'use client';

import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCw, Send, Trash2 } from 'lucide-react';
import { api, useDeliveries, useInvalidate, type Delivery } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '../Providers';
import { Button, IconButton } from '../ui/button';
import { DataTable, FilterBar, Pagination } from '../ui/data';
import { EmptyState, Panel, QueryView, StatusIndicator, Time, type Tone } from '../ui/display';
import { SearchInput, Select } from '../ui/form';
import { ConfirmDialog } from '../ui/overlay';
import { useToast } from '../ui/toast';

/** Queued is not sent: only SENT means that Discord accepted the message. */
function deliveryState(d: Delivery): { tone: Tone; label: string } {
  switch (d.status) {
    case 'SENT':
      return { tone: 'ok', label: 'Sent' };
    case 'PENDING':
      return { tone: 'waiting', label: 'Queued' };
    case 'SENDING':
      return { tone: 'busy', label: 'Sending' };
    case 'RETRYING':
      return { tone: 'warn', label: 'Retry scheduled' };
    case 'FAILED':
      // Given up before using every attempt: the answer meant that trying again is pointless
      return { tone: 'bad', label: d.attemptCount < d.maxAttempts ? 'Permanent failure' : 'Failed' };
    default:
      return { tone: 'neutral', label: 'Cancelled' };
  }
}

export function DeliveryHistory({ isConfigured }: { isConfigured: boolean }) {
  const [params, setUrl] = useUrlState();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [isClearing, setClearing] = useState(false);
  const status = params.get('status') ?? '';
  const query = useDeliveries({ search: term, status, page, limit: 10 });
  const { mask } = usePrefs();
  const toast = useToast();
  const invalidate = useInvalidate();
  const [retrying, setRetrying] = useState<string | null>(null);
  const clearing = useSubmit();
  useEffect(() => {
    const timer = setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const clear = () => {
    setSearch('');
    setPage(1);
    setUrl({ status: null });
  };
  const retry = async (d: Delivery) => {
    setRetrying(d.id);
    try {
      await api(`/api/notifications/history/${d.id}/retry`, 'POST');
      toast.info('Queued for another attempt.');
    } catch (err: any) {
      toast.error(err.message);
    }
    await invalidate('deliveries', 'notification-settings');
    setRetrying(null);
  };
  const retryButton = (d: Delivery) =>
    d.status === 'FAILED' || d.status === 'CANCELLED' ? (
      <Button size="sm" icon={RotateCw} loading={retrying === d.id} disabled={!isConfigured} onClick={() => retry(d)} aria-label={`Retry ${d.title}`}>
        Retry
      </Button>
    ) : null;
  const attempts = (d: Delivery) => (
    <>
      {d.attemptCount} of {d.maxAttempts}
      {d.status === 'RETRYING' && (
        <span className="block text-fg-3">
          next <Time value={d.nextAttemptAt} />
        </span>
      )}
    </>
  );
  const error = (d: Delivery) => (d.status !== 'SENT' && d.lastError ? <span className="line-clamp-2 break-words text-fg-2">{mask(d.lastError)}{d.responseCode ? ` (HTTP ${d.responseCode})` : ''}</span> : null);
  const State = ({ d }: { d: Delivery }) => {
    const { tone, label } = deliveryState(d);
    return <StatusIndicator tone={tone}>{label}</StatusIndicator>;
  };

  return (
    <Panel
      id="deliveries"
      title="Delivery history"
      description="Messages for Discord. Events in the bell menu are separate and stay in PulseDNS."
      flush
      actions={
        <>
          <IconButton icon={RefreshCw} label="Refresh history" loading={query.isFetching && !query.isLoading} onClick={() => query.refetch()} />
          <Button size="sm" icon={Trash2} disabled={!Object.keys(query.data?.counts ?? {}).length} onClick={() => setClearing(true)}>
            Clear history
          </Button>
        </>
      }
    >
      <div className="border-b px-4 py-3 sm:px-5">
        <FilterBar active={status ? 1 : 0} onClear={clear} search={<SearchInput label="Search deliveries" value={search} onChange={setSearch} />}>
          <Select aria-label="Delivery status" className="md:!w-48" value={status} onChange={(e) => { setPage(1); setUrl({ status: e.target.value }); }}>
            <option value="">Any status</option>
            <option value="SENT">Sent</option>
            <option value="PENDING">Queued</option>
            <option value="RETRYING">Retry scheduled</option>
            <option value="FAILED">Failed</option>
          </Select>
        </FilterBar>
      </div>
      <QueryView query={query} what="deliveries">
        {(data) =>
          data.deliveries.length === 0 ? (
            Object.keys(data.counts).length === 0 ? (
              <EmptyState icon={Send} title="Nothing sent yet">
                {isConfigured ? 'Messages appear here when an event you selected happens.' : 'Add a Discord webhook to start sending messages.'}
              </EmptyState>
            ) : (
              <EmptyState icon={Send} title="No deliveries match" action={<Button onClick={clear}>Clear filters</Button>} />
            )
          ) : (
            <>
              <DataTable
                label="Deliveries"
                rows={data.deliveries}
                columns={[
                  {
                    key: 'event', header: 'Event', className: 'w-1/3',
                    cell: (d) => (
                      <>
                        <span className="font-medium">{d.title}</span>
                        <span className="line-clamp-1 break-words text-fg-3">{mask(d.domain || d.description)}</span>
                      </>
                    ),
                  },
                  { key: 'status', header: 'Status', cell: (d) => <State d={d} /> },
                  { key: 'attempts', header: 'Attempts', className: 'whitespace-nowrap', cell: attempts },
                  { key: 'error', header: 'Error', className: 'max-w-[280px] max-lg:hidden', cell: (d) => error(d) ?? <span className="text-fg-3">None</span> },
                  { key: 'time', header: 'Created', className: 'whitespace-nowrap', cell: (d) => <Time value={d.createdAt} /> },
                  { key: 'actions', header: 'Actions', className: 'w-px text-right', cell: retryButton },
                ]}
                card={(d) => (
                  <div className="text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <State d={d} />
                      <span className="text-xs text-fg-3">
                        <Time value={d.createdAt} />
                      </span>
                    </div>
                    <p className="mt-1 text-base font-medium">{d.title}</p>
                    <p className="break-words text-fg-3">{mask(d.domain || d.description)}</p>
                    {error(d)}
                    <div className="mt-1 flex items-center justify-between gap-3">
                      <span className="text-fg-3">Attempt {attempts(d)}</span>
                      {retryButton(d)}
                    </div>
                  </div>
                )}
              />
              <Pagination page={page} totalPages={data.totalPages} total={data.total} noun={data.total === 1 ? 'delivery' : 'deliveries'} onPage={setPage} />
            </>
          )
        }
      </QueryView>
      <ConfirmDialog
        isOpen={isClearing}
        onClose={() => setClearing(false)}
        isLoading={clearing.busy}
        isDestructive
        title="Clear the delivery history?"
        message="All deliveries are deleted, including messages that are still queued and have not been sent."
        confirmLabel="Clear history"
        onConfirm={() =>
          clearing.submit(async () => {
            try {
              const data = await api('/api/notifications/history', 'DELETE');
              toast.success(data.message);
              setClearing(false);
              clear();
            } catch (err: any) {
              toast.error(err.message);
            }
            await invalidate('deliveries');
          })
        }
      />
    </Panel>
  );
}
