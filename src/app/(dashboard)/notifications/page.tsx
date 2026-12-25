'use client';

import React from 'react';
import { useDeliveries, useNotificationSettings } from '@/lib/queries';
import { DeliveryHistory } from '@/components/notifications/DeliveryHistory';
import { DiscordConfig } from '@/components/notifications/DiscordConfig';
import { PageHeader, QueryView, Skeleton, StatusIndicator, Time, type Tone } from '@/components/ui/display';

function channel(s: Record<string, any>): { tone: Tone; label: string } {
  if (!s.isConfigured) return { tone: 'neutral', label: 'Not configured' };
  if (!s.enabled) return { tone: 'paused', label: 'Turned off' };
  if (s.status === 'INVALID_WEBHOOK') return { tone: 'bad', label: 'Webhook rejected' };
  if (s.status === 'RATE_LIMITED') return { tone: 'waiting', label: 'Rate limited' };
  if (s.status === 'DELIVERY_FAILED') return { tone: 'bad', label: 'Delivery failed' };
  // Saving a webhook says nothing about whether Discord accepts it
  if (!s.lastDeliveredAt && !s.lastTestedAt) return { tone: 'neutral', label: 'Not tested yet' };
  return { tone: 'ok', label: 'Connected' };
}

export default function NotificationsPage() {
  const settings = useNotificationSettings();
  const counts = useDeliveries({ page: 1, limit: 1 }).data?.counts;
  const n = (...keys: string[]) => (counts ? String(keys.reduce((sum, k) => sum + (counts[k] ?? 0), 0)) : '—');

  return (
    <>
      <PageHeader title="Notifications" description="Send events to a Discord channel, and see what was delivered." />
      <QueryView
        query={settings}
        what="notification settings"
        loading={
          <div role="status" className="space-y-6">
            <span className="sr-only">Loading</span>
            <Skeleton className="h-24" />
            <Skeleton className="h-96" />
          </div>
        }
      >
        {(s) => {
          const { tone, label } = channel(s);
          return (
            <>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line lg:grid-cols-5">
                {(
                  [
                    ['Discord', <StatusIndicator key="s" tone={tone} className="!text-base">{label}</StatusIndicator>, s.statusMessage && s.isConfigured && tone !== 'ok' ? s.statusMessage : null],
                    ['Last delivered', <Time key="t" value={s.lastDeliveredAt} />, null],
                    ['Sent', n('SENT'), null],
                    ['Waiting', n('PENDING', 'SENDING', 'RETRYING'), 'Queued or scheduled again'],
                    ['Failed', n('FAILED'), null],
                  ] as [string, React.ReactNode, string | null][]
                ).map(([term, value, note]) => (
                  <div key={term} className="min-w-0 bg-surface px-4 py-3.5 last:max-lg:col-span-2 sm:px-5">
                    <dt className="text-sm text-fg-2">{term}</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
                    {note && <dd className="break-words text-sm text-fg-3">{note}</dd>}
                  </div>
                ))}
              </dl>
              <DiscordConfig settings={s} />
              <DeliveryHistory isConfigured={s.isConfigured} />
            </>
          );
        }}
      </QueryView>
    </>
  );
}
