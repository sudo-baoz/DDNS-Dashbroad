'use client';

import React, { useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, useAgents, useInvalidate, useRecords, useSettings, type Job } from '@/lib/queries';
import { formatInterval } from '@/lib/format';
import { useSubmit } from '@/lib/use-submit';
import { usePrefs } from '../Providers';
import { Button, buttonClass } from '../ui/button';
import { Field, FormError, Input, RadioGroup, Select } from '../ui/form';
import { Modal } from '../ui/overlay';
import { useToast } from '../ui/toast';
import { AgentStatusLabel, Skeleton, textLink } from '../ui/display';

const INTERVALS = [60, 300, 900, 1800, 3600, 21600, 86400];
const intervalLabel = (s: number) =>
  s < 60 ? `Every ${s} seconds` : s < 3600 ? `Every ${s / 60} ${s === 60 ? 'minute' : 'minutes'}` : s < 86400 ? `Every ${s / 3600} ${s === 3600 ? 'hour' : 'hours'}` : `Every ${s / 86400} ${s === 86400 ? 'day' : 'days'}`;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[28px_1fr] gap-x-3">
      <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full border border-line-strong text-sm font-semibold text-fg-2">
        {n}
      </span>
      <h3 className="self-center text-base font-semibold">{title}</h3>
      <div className="col-start-2 mt-3 space-y-4 max-sm:col-span-2 max-sm:col-start-1">{children}</div>
    </section>
  );
}

export function useJobForm({ job, recordId: preset, onDone }: { job?: Job; recordId?: string; onDone?: (jobId: string) => void }) {
  const records = useRecords();
  const agents = useAgents();
  const settings = useSettings();
  const invalidate = useInvalidate();
  const toast = useToast();
  const { mask } = usePrefs();
  const formId = useId();
  const { busy, error, submit, clear } = useSubmit();
  const [draft, setDraft] = useState<{ name?: string; recordId?: string; sourceMode?: 'SERVER_IP' | 'REMOTE_AGENT'; remoteAgentId?: string; intervalSeconds?: number }>({});
  const set = (patch: typeof draft) => {
    setDraft((d) => ({ ...d, ...patch }));
    clear();
  };

  // Records without a job come first: a second job for the same record would only repeat its work
  const usable = useMemo(
    () => (records.data ?? []).filter((r) => r.type === 'A' || r.type === 'AAAA').sort((a, b) => a.jobs.length - b.jobs.length || a.name.localeCompare(b.name)),
    [records.data]
  );
  const value = {
    name: draft.name ?? job?.name ?? '',
    recordId: draft.recordId ?? job?.recordId ?? preset ?? usable[0]?.id ?? '',
    sourceMode: draft.sourceMode ?? job?.sourceMode ?? 'SERVER_IP',
    remoteAgentId: draft.remoteAgentId ?? job?.remoteAgentId ?? agents.data?.[0]?.id ?? '',
    intervalSeconds: draft.intervalSeconds ?? job?.intervalSeconds ?? settings.data?.settings.defaultInterval ?? 300,
  };
  const record = usable.find((r) => r.id === value.recordId);
  const agent = agents.data?.find((a) => a.id === value.remoteAgentId);
  const ipVersion = record?.type === 'AAAA' ? 'IPv6' : 'IPv4';
  const others = record?.jobs.filter((j) => j.id !== job?.id) ?? [];
  const isRemote = value.sourceMode === 'REMOTE_AGENT';
  const isReady = !!record && (!isRemote || !!agent);
  const isLoading = !records.data || !agents.data || !settings.data;

  const save = () =>
    submit(async () => {
      const data = await api<{ job: { id: string; name: string } }>(job ? `/api/jobs/${job.id}` : '/api/jobs', job ? 'PATCH' : 'POST', {
        name: value.name,
        recordId: job ? undefined : value.recordId,
        ipVersion,
        sourceMode: value.sourceMode,
        remoteAgentId: isRemote ? value.remoteAgentId : undefined,
        intervalSeconds: value.intervalSeconds,
        enabled: job ? undefined : true,
      });
      toast.success(`${data.job.name} was ${job ? 'updated' : 'created'}.`);
      await invalidate('jobs', 'records', 'zones', 'agents');
      onDone?.(data.job.id);
    });

  const loadError = records.error || agents.error;
  const form = isLoading ? (
    loadError && !(records.data && agents.data) ? (
      <FormError>{(loadError as Error).message}</FormError>
    ) : (
      <div role="status" className="space-y-4">
        <span className="sr-only">Loading</span>
        <Skeleton className="h-16" />
        <Skeleton className="h-28" />
        <Skeleton className="h-16" />
      </div>
    )
  ) : usable.length === 0 ? (
    <div className="text-fg-2">
      <p>A job needs an A or AAAA record to update, and there are none yet.</p>
      <Link href="/records?new=1" className={`${buttonClass('primary')} mt-4`}>
        Create DNS record
      </Link>
    </div>
  ) : (
    <form
      id={formId}
      className="space-y-7"
      onSubmit={(e) => {
        e.preventDefault();
        if (isReady) save();
      }}
    >
      <Step n={1} title="DNS record">
        <Field label="Target DNS Record" hint={others.length > 0 ? `${others[0].name} already updates this record.` : job ? 'To update another record, create a new job.' : null}>
          {(p) => (
            <Select {...p} required disabled={!!job} value={value.recordId} onChange={(e) => set({ recordId: e.target.value })}>
              {usable.map((r) => (
                <option key={r.id} value={r.id}>
                  {mask(`${r.name} (${r.type}), now ${r.content}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="IP Protocol" hint="Set by the record type.">
          {(p) => (
            <Select {...p} value={ipVersion} disabled>
              <option value="IPv4">IPv4 (A record)</option>
              <option value="IPv6">IPv6 (AAAA record)</option>
            </Select>
          )}
        </Field>
      </Step>

      <Step n={2} title="IP source">
        <RadioGroup
          label="Where the address comes from"
          value={value.sourceMode}
          onChange={(sourceMode) => set({ sourceMode })}
          className="sm:grid-cols-2"
          options={[
            { value: 'SERVER_IP', label: 'This server', hint: 'Public address of the machine running PulseDNS.' },
            { value: 'REMOTE_AGENT', label: 'Remote agent', hint: 'Address reported by a client on another network.' },
          ]}
        />
        {isRemote &&
          (agents.data?.length ? (
            <div className="space-y-2">
              <Field label="Agent">
                {(p) => (
                  <Select {...p} value={value.remoteAgentId} onChange={(e) => set({ remoteAgentId: e.target.value })}>
                    {agents.data.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              {agent && (
                <p className="flex flex-wrap items-center gap-x-3 text-sm text-fg-2">
                  <AgentStatusLabel status={agent.status} />
                  {(ipVersion === 'IPv6' ? agent.lastReportedIPv6 : agent.lastReportedIPv4)
                    ? `Last reported ${mask((ipVersion === 'IPv6' ? agent.lastReportedIPv6 : agent.lastReportedIPv4) as string)}`
                    : `Has not reported an ${ipVersion} address yet. The job will wait for one.`}
                </p>
              )}
            </div>
          ) : (
            <p className="rounded border border-warn/40 bg-warn/10 p-3 text-sm">
              No remote agents yet.{' '}
              <Link href="/agents?new=1" className={textLink}>
                Add an agent
              </Link>{' '}
              first, then create this job.
            </p>
          ))}
      </Step>

      <Step n={3} title="Schedule and name">
        <Field label="Check Interval">
          {(p) => (
            <Select {...p} value={value.intervalSeconds} onChange={(e) => set({ intervalSeconds: Number(e.target.value) })}>
              {[...new Set([...INTERVALS, value.intervalSeconds])]
                .sort((a, b) => a - b)
                .map((s) => (
                  <option key={s} value={s}>
                    {intervalLabel(s)}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label="Job Name">
          {(p) => <Input {...p} required maxLength={120} placeholder="Home server IPv4" value={value.name} onChange={(e) => set({ name: e.target.value })} />}
        </Field>
      </Step>

      {isReady && (
        <Step n={4} title="Review">
          <p className="rounded border bg-raised p-3 text-fg-2" data-testid="job-review">
            Every <strong className="font-semibold text-fg">{formatInterval(value.intervalSeconds)}</strong>, PulseDNS takes the {ipVersion} address of{' '}
            <strong className="font-semibold text-fg">{isRemote ? agent?.name : 'this server'}</strong> and writes it to{' '}
            <strong className="break-all font-mono text-sm font-medium text-fg">{mask(record.name)}</strong> when it has changed.
          </p>
        </Step>
      )}
      <FormError>{error}</FormError>
    </form>
  );

  const button = (
    <Button type="submit" form={formId} variant="primary" loading={busy} disabled={isLoading || !isReady}>
      {job ? 'Save Changes' : 'Create Job'}
    </Button>
  );
  return { form, button, isDirty: Object.keys(draft).length > 0 };
}

function JobDialogBody({ job, recordId, onClose, isOpen }: { job?: Job; recordId?: string; onClose: () => void; isOpen: boolean }) {
  const { form, button, isDirty } = useJobForm({ job, recordId, onDone: onClose });
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      dirty={isDirty}
      title={job ? 'Edit DDNS job' : 'Create DDNS job'}
      description={job ? job.name : 'Keeps one DNS record pointed at a changing address.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {button}
        </>
      }
    >
      {form}
    </Modal>
  );
}

/** A new `key` per opening starts every form from saved values, never from an abandoned draft. */
export function JobDialog({ state, onClose }: { state: { job?: Job; recordId?: string; key: number } | null; onClose: () => void }) {
  const last = React.useRef(state);
  if (state) last.current = state;
  if (!last.current) return null;
  return <JobDialogBody key={last.current.key} job={last.current.job} recordId={last.current.recordId} isOpen={!!state} onClose={onClose} />;
}
