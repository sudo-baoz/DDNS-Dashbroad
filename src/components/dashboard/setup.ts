'use client';

import { useNotificationSettings, useRecords, useStats, useZones } from '@/lib/queries';

export const SETUP_STEPS = [
  { id: 'connect', title: 'Connect Cloudflare', optional: false },
  { id: 'sync', title: 'Sync domains', optional: false },
  { id: 'select', title: 'Choose records', optional: false },
  { id: 'job', title: 'Create a job', optional: false },
  { id: 'test', title: 'Test an update', optional: false },
  { id: 'notify', title: 'Discord notifications', optional: true },
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number]['id'];

/** Setup progress, read from what exists. Nothing is stored, so it cannot disagree with reality. */
export function useSetup() {
  const stats = useStats();
  const zones = useZones();
  const records = useRecords();
  const notifications = useNotificationSettings();
  const jobs = stats.data?.jobs ?? [];
  const done: Record<SetupStep, boolean> = {
    connect: !!stats.data?.connectedProviders.length,
    sync: !!zones.data?.length,
    select: !!records.data?.some((r) => r.isManaged) || jobs.length > 0,
    job: jobs.length > 0,
    test: jobs.some((j) => j.status === 'SUCCESS'),
    notify: !!notifications.data?.isConfigured,
  };
  return {
    done,
    next: SETUP_STEPS.find((s) => !done[s.id])?.id ?? null,
    isLoading: !stats.data || !zones.data || !records.data || !notifications.data,
  };
}
