'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck } from 'lucide-react';
import clsx from 'clsx';
import { useActivity, type Log } from '@/lib/queries';
import { usePersisted } from '@/lib/use-persisted';
import { eventHref } from '@/lib/format';
import { Button, IconButton, buttonClass } from '../ui/button';
import { Popover } from '../ui/overlay';
import { ErrorState, Private, SkeletonRows, StatusIcon, Time, severityLabel, severityTone } from '../ui/display';
import { Segmented } from '../ui/data';

/**
 * Read state is kept per browser. PulseDNS has no user accounts, so a shared flag in the database
 * would let one person's click hide an alert from everyone else.
 */
function useReadState() {
  const [raw, save] = usePersisted<string>('pulsedns_notifications_read', '{}');
  const state = useMemo<{ before?: string; ids?: string[] }>(() => {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }, [raw]);
  return {
    isRead: (log: Log) => (!!state.before && log.createdAt <= state.before) || !!state.ids?.includes(log.id),
    markRead: (log: Log) => save(JSON.stringify({ ...state, ids: [...(state.ids ?? []), log.id].slice(-200) })),
    markAllRead: (latest: Log) => save(JSON.stringify({ before: latest.createdAt, ids: [] })),
  };
}

export function NotificationCenter() {
  const query = useActivity({ notable: 'true', limit: 30 });
  const { isRead, markRead, markAllRead } = useReadState();
  const [filter, setFilter] = useState<'all' | 'problems'>('all');
  const logs = query.data?.logs ?? [];
  const unread = logs.filter((l) => !isRead(l)).length;
  const shown = filter === 'all' ? logs : logs.filter((l) => l.severity === 'ERROR' || l.severity === 'WARN');

  return (
    <Popover
      label="Notifications"
      className="w-[min(420px,calc(100vw-16px))] !p-0"
      trigger={(props) => (
        <IconButton icon={Bell} label={unread ? `Notifications, ${unread} unread` : 'Notifications'} {...props}>
          {unread > 0 && (
            <span aria-hidden className="absolute right-0.5 top-0.5 min-w-[17px] rounded-full bg-[#c42b2b] px-1 text-center text-[11px] font-semibold leading-[17px] text-white">
              {unread}
            </span>
          )}
        </IconButton>
      )}
    >
      {(close) => (
        <>
          <div className="flex items-center justify-between gap-2 border-b p-3">
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All' },
                { value: 'problems', label: 'Problems' },
              ]}
            />
            <Button size="sm" variant="ghost" icon={CheckCheck} disabled={!unread} onClick={() => markAllRead(logs[0])}>
              Mark all as read
            </Button>
          </div>
          {!query.data && query.error ? (
            <ErrorState what="notifications" error={query.error} onRetry={query.refetch} />
          ) : !query.data ? (
            <SkeletonRows rows={4} />
          ) : shown.length === 0 ? (
            <p className="px-4 py-10 text-center text-fg-2">{filter === 'all' ? 'Nothing has happened yet.' : 'No problems reported.'}</p>
          ) : (
            <ul className="divide-y">
              {shown.map((log) => {
                const read = isRead(log);
                return (
                  <li key={log.id} className={clsx('flex gap-3 px-4 py-3', !read && 'bg-primary/5')}>
                    <StatusIcon tone={severityTone(log.severity)} className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={eventHref(log) ?? `/activity?event=${log.id}`}
                        onClick={() => {
                          markRead(log);
                          close();
                        }}
                        className="line-clamp-3 break-words text-sm hover:underline"
                      >
                        <span className="sr-only">
                          {severityLabel(log.severity)}
                          {!read && ', unread'}:{' '}
                        </span>
                        <Private mono={false}>{log.description}</Private>
                      </Link>
                      <div className="mt-1 flex items-center gap-3 text-xs text-fg-3">
                        <Time value={log.createdAt} />
                        {!read && (
                          <button onClick={() => markRead(log)} className="-my-1 rounded py-1 font-medium text-primary-text hover:underline">
                            Mark as read
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="sticky bottom-0 flex gap-2 border-t bg-raised p-3">
            <Link href="/activity" onClick={close} className={clsx(buttonClass('secondary', 'sm'), 'flex-1')}>
              View all activity
            </Link>
            <Link href="/notifications" onClick={close} className={clsx(buttonClass('ghost', 'sm'), 'flex-1')}>
              Discord deliveries
            </Link>
          </div>
        </>
      )}
    </Popover>
  );
}
