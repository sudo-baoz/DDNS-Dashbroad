'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { api, useActivity, useInvalidate, useIpHistory, type Log } from '@/lib/queries';

import { useToast } from './ui/toast';
import { ConfirmDialog } from './ui/overlay';
import { Private, QueryView, Skeleton, StatusIcon, Time, severityLabel, severityTone } from './ui/display';

/** Short event list for drawers. */
export function LogList({ logs, empty = 'No events recorded.' }: { logs: Log[]; empty?: string }) {
  if (!logs.length) return <p className="text-fg-3">{empty}</p>;
  return (
    <ul className="divide-y rounded border">
      {logs.map((log) => (
        <li key={log.id} className="flex gap-2.5 px-3 py-2.5">
          <StatusIcon tone={severityTone(log.severity)} className="!h-4 !w-4 mt-0.5" />
          <div className="min-w-0 text-sm">
            <Link href={`/activity?event=${log.id}`} className="break-words hover:underline">
              <span className="sr-only">{severityLabel(log.severity)}: </span>
              <Private mono={false}>{log.description}</Private>
            </Link>
            <span className="block text-xs text-fg-3">
              <Time value={log.createdAt} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Latest events about one thing, found by its id or, for domains, by its name. */
export function RelatedActivity(filter: { resourceId?: string; search?: string }) {
  const query = useActivity({ ...filter, limit: 8 });
  return (
    <QueryView query={query} what="activity" loading={<Skeleton className="h-24" />}>
      {(data) => <LogList logs={data.logs} />}
    </QueryView>
  );
}

export function RecordIpHistory({ recordId }: { recordId: string }) {
  const query = useIpHistory({ recordId, limit: '10' });
  return (
    <QueryView query={query} what="IP history" loading={<Skeleton className="h-24" />}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-fg-3">No address changes recorded.</p>
        ) : (
          <ol className="divide-y rounded border">
            {rows.map((h) => (
              <li key={h.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2 text-sm">
                <span className="min-w-0 break-all">
                  {h.oldIp && (
                    <>
                      <Private className="text-fg-3">{h.oldIp}</Private>
                      <span className="mx-1.5 text-fg-3" aria-label="changed to">→</span>
                    </>
                  )}
                  <Private>{h.newIp}</Private>
                </span>
                <span className="text-xs text-fg-3">
                  <Time value={h.changedAt} />
                </span>
              </li>
            ))}
          </ol>
        )
      }
    </QueryView>
  );
}

type JobRef = { id: string; name: string; enabled: boolean };

/** Run, pause, resume and delete, with the outcome taken from the server's answer. */
export function useJobActions() {
  const toast = useToast();
  const invalidate = useInvalidate();
  const [busy, setBusy] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<JobRef | null>(null);
  const perform = async (key: string, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    try {
      await work();
    } catch (err: any) {
      toast.error(err.message);
    }
    await invalidate('jobs', 'records', 'zones', 'agents', 'analytics', 'ip-history');
    setBusy(null);
  };

  return {
    busy,
    run: (job: Pick<JobRef, 'id' | 'name'>) =>
      perform(`run:${job.id}`, async () => {
        const result = await api(`/api/jobs/${job.id}/run`, 'POST');
        const message = `${job.name}: ${result.message}`;
        if (result.status === 'SUCCESS') toast.success(message);
        else if (result.status === 'FAILED') toast.error(message);
        else toast.info(message);
      }),
    toggle: (job: JobRef) =>
      perform(`toggle:${job.id}`, async () => {
        await api(`/api/jobs/${job.id}`, 'PATCH', { enabled: !job.enabled });
        toast.success(`${job.name} was ${job.enabled ? 'paused' : 'resumed'}.`);
      }),
    askDelete: (job: JobRef) => setToDelete(job),
    dialog: (
      <ConfirmDialog
        isOpen={!!toDelete}
        onClose={() => setToDelete(null)}
        isLoading={busy === `delete:${toDelete?.id}`}
        onConfirm={() =>
          toDelete &&
          perform(`delete:${toDelete.id}`, async () => {
            await api(`/api/jobs/${toDelete.id}`, 'DELETE');
            toast.success(`${toDelete.name} was deleted.`);
            setToDelete(null);
          })
        }
        title="Delete this job?"
        message={
          <>
            <strong className="font-medium text-fg">{toDelete?.name}</strong> stops checking right away, and its run history is deleted. The DNS record stays as it is.
          </>
        }
        confirmLabel="Delete Job"
        isDestructive
      />
    ),
  };
}

/** Everything one log entry says, as text for a ticket or a chat. */
export function logText(log: Log, mask: (text: string) => string) {
  return mask(`${log.createdAt} ${severityLabel(log.severity)} ${log.action}\n${log.description}${log.metadata ? `\n${log.metadata}` : ''}`);
}

export const cardGrid = clsx('grid gap-4 md:grid-cols-2 2xl:grid-cols-3');
