'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, Radio, Trash2 } from 'lucide-react';
import { api, useAgent, useAgents, useInvalidate, type Agent } from '@/lib/queries';
import { formatInterval } from '@/lib/format';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { AgentSetup } from '@/components/forms/AgentSetup';
import { LogList, cardGrid } from '@/components/lists';
import { Button, CopyButton, buttonClass } from '@/components/ui/button';
import { AgentStatusLabel, Badge, Details, EmptyState, JobStatusLabel, PageHeader, Panel, Private, QueryView, SectionTitle, Skeleton, Time } from '@/components/ui/display';
import { Field, FormError, Input } from '@/components/ui/form';
import { ConfirmDialog, Modal, SideDrawer } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';

const HOUR = 3_600_000;
const jobError = (a: Agent) => a.jobs.find((j) => j.enabled && j.status === 'FAILED' && j.lastError)?.lastError;
const hasIssue = (a: Agent) => a.status === 'OFFLINE' || a.jobs.some((j) => j.enabled && (j.status === 'FAILED' || j.status === 'WAITING_FOR_IP'));

function Address({ label, ip, at }: { label: string; ip: string | null; at: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-fg-3">{label}</dt>
      <dd>
        {ip ? <Private className="block break-all text-sm">{ip}</Private> : <span className="text-sm text-fg-3">Not reported</span>}
        {at && (
          <span className="text-xs text-fg-3">
            <Time value={at} />
          </span>
        )}
      </dd>
    </div>
  );
}

export default function AgentsPage() {
  const [params, setUrl] = useUrlState();
  const query = useAgents();
  const { mask } = usePrefs();
  const [isCreating, setCreating] = useState(false);
  const [toRevoke, setToRevoke] = useState<Agent | null>(null);
  const revoke = useSubmit();
  const invalidate = useInvalidate();
  const toast = useToast();
  const isNew = params.get('new');
  useEffect(() => {
    if (!isNew) return;
    setCreating(true);
    setUrl({ new: null });
  }, [isNew, setUrl]);

  return (
    <>
      <PageHeader
        title="Remote agents"
        description="Small clients on other networks that report their public address, so their DNS can be updated from here."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
            Add agent
          </Button>
        }
      />
      <QueryView
        query={query}
        what="agents"
        loading={
          <div role="status" className={cardGrid}>
            <span className="sr-only">Loading</span>
            {[1, 2, 3].map((n) => (
              <Skeleton key={n} className="h-64" />
            ))}
          </div>
        }
      >
        {(agents) =>
          agents.length === 0 ? (
            <Panel>
              <EmptyState icon={Radio} title="No agents yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Add first agent</Button>}>
                Use an agent when a record should follow the address of another place, such as your home while PulseDNS runs on a VPS. Records that follow this server need no agent.
              </EmptyState>
            </Panel>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line sm:grid-cols-5">
                {[
                  ['Agents', agents.length],
                  ['Online', agents.filter((a) => a.status === 'ONLINE').length],
                  ['Offline', agents.filter((a) => a.status === 'OFFLINE').length],
                  ['Seen in the last hour', agents.filter((a) => a.lastSeenAt && Date.now() - new Date(a.lastSeenAt).getTime() < HOUR).length],
                  ['With issues', agents.filter(hasIssue).length],
                ].map(([label, n]) => (
                  <div key={label} className="bg-surface px-4 py-3 last:max-sm:col-span-2 sm:px-5">
                    <dt className="text-sm text-fg-2">{label}</dt>
                    <dd className="text-xl font-semibold tabular-nums">{n}</dd>
                  </div>
                ))}
              </dl>
              <ul className={cardGrid}>
                {agents.map((a) => (
                  <li key={a.id} aria-label={a.name} className="flex min-w-0 flex-col rounded-lg border bg-surface">
                    <div className="flex-1 p-5">
                      <div className="flex items-start justify-between gap-3">
                        <h2 className="min-w-0 break-words text-lg font-medium">
                          <button onClick={() => setUrl({ agent: a.id })} className="text-left hover:underline">
                            {a.name}
                          </button>
                        </h2>
                        <AgentStatusLabel status={a.status} />
                      </div>
                      <p className="text-sm text-fg-3">
                        {a.lastSeenAt ? <>Last seen <Time value={a.lastSeenAt} /></> : 'Waiting for its first report'}
                      </p>
                      <dl className="mt-4 grid grid-cols-2 gap-4">
                        <Address label="IPv4" ip={a.lastReportedIPv4} at={a.lastReportedIPv4At} />
                        <Address label="IPv6" ip={a.lastReportedIPv6} at={a.lastReportedIPv6At} />
                      </dl>
                      {jobError(a) && <p className="mt-4 line-clamp-2 break-words border-l-2 border-bad pl-3 text-sm text-fg-2">{mask(jobError(a) as string)}</p>}
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t px-5 py-2.5">
                      <span className="text-sm text-fg-2">
                        {a.jobs.length === 0 ? 'No linked jobs' : `${a.jobs.length} linked ${a.jobs.length === 1 ? 'job' : 'jobs'}`}
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => setUrl({ agent: a.id })} aria-label={`Details of ${a.name}`}>
                        Details
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="max-w-[80ch] text-sm text-fg-3">
                An agent counts as offline after missing three check intervals of its fastest active job, and never sooner than 15 minutes.
              </p>
            </>
          )
        }
      </QueryView>
      <AgentDrawer id={params.get('agent')} onClose={() => setUrl({ agent: null })} onRevoke={setToRevoke} />
      <CreateAgent isOpen={isCreating} onClose={() => setCreating(false)} />
      <ConfirmDialog
        isOpen={!!toRevoke}
        onClose={() => setToRevoke(null)}
        isLoading={revoke.busy}
        isDestructive
        title="Revoke this agent?"
        confirmLabel="Revoke"
        message={
          <>
            Reports from <strong className="font-medium text-fg">{toRevoke?.name}</strong> are rejected right away.
            {toRevoke?.jobs.length ? ` ${toRevoke.jobs.length === 1 ? 'Its job stays' : `Its ${toRevoke.jobs.length} jobs stay`}, but cannot run until another source is chosen.` : ''}
          </>
        }
        onConfirm={() =>
          toRevoke &&
          revoke.submit(async () => {
            try {
              await api(`/api/agent/tokens?id=${toRevoke.id}`, 'DELETE');
              toast.success(`${toRevoke.name} was revoked.`);
              setToRevoke(null);
              setUrl({ agent: null });
            } catch (err: any) {
              toast.error(err.message);
            }
            await invalidate('agents', 'jobs');
          })
        }
      />
    </>
  );
}

function CreateAgent({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const { busy, error, submit, clear } = useSubmit();
  const invalidate = useInvalidate();
  const close = () => {
    onClose();
    setName('');
    clear();
    // The token leaves memory with the dialog; wait for the closing animation
    setTimeout(() => setCreated(null), 300);
  };
  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      dirty={!created && !!name}
      size={created ? 'wide' : 'form'}
      title={created ? `${created.name} is ready to connect` : 'Add remote agent'}
      description={created ? 'Copy the token now. It is not shown again.' : 'Creates a token that lets one machine report its address.'}
      footer={
        created ? (
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" form="create-agent" variant="primary" loading={busy}>
              Create token
            </Button>
          </>
        )
      }
    >
      {created ? (
        <>
          <div className="mb-6">
            <Field label="Agent token">
              {(p) => (
                <div className="flex gap-2">
                  <Input {...p} readOnly value={created.token} className="font-mono text-sm" onFocus={(e) => e.target.select()} />
                  <CopyButton value={created.token} label="Copy token" />
                </div>
              )}
            </Field>
          </div>
          <AgentSetup />
        </>
      ) : (
        <form
          id="create-agent"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit(async () => {
              const data = await api('/api/agent/tokens', 'POST', { name });
              setCreated({ name: data.agent.name, token: data.token });
              await invalidate('agents');
            });
          }}
        >
          <Field label="Agent name" hint="Name the machine or the place it is in.">
            {(p) => <Input {...p} required data-autofocus maxLength={80} placeholder="Home server" value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <FormError>{error}</FormError>
        </form>
      )}
    </Modal>
  );
}

function AgentDrawer({ id, onClose, onRevoke }: { id: string | null; onClose: () => void; onRevoke: (agent: Agent) => void }) {
  const query = useAgent(id);
  const agent = query.data?.agent;
  return (
    <SideDrawer
      isOpen={!!id}
      onClose={onClose}
      title={agent?.name ?? 'Agent'}
      description={agent && <AgentStatusLabel status={agent.status} />}
      footer={
        agent && (
          <Button icon={Trash2} onClick={() => onRevoke(agent)}>
            Revoke agent
          </Button>
        )
      }
    >
      <QueryView query={query} what="this agent">
        {({ agent: a, history, logs }) => (
          <>
            <Details
              items={[
                ['Last seen', <Time key="s" value={a.lastSeenAt} absolute />],
                ['IPv4', a.lastReportedIPv4 ? <Private key="4" className="break-all">{a.lastReportedIPv4}</Private> : 'Not reported'],
                ['IPv4 report', <Time key="4t" value={a.lastReportedIPv4At} absolute />],
                ['IPv6', a.lastReportedIPv6 ? <Private key="6" className="break-all">{a.lastReportedIPv6}</Private> : 'Not reported'],
                ['IPv6 report', <Time key="6t" value={a.lastReportedIPv6At} absolute />],
                ['Added', <Time key="c" value={a.createdAt} absolute />],
              ]}
            />
            <SectionTitle>Linked jobs</SectionTitle>
            {a.jobs.length === 0 ? (
              <div className="text-fg-2">
                <p>Reports are stored, but no job uses them yet.</p>
                <Link href="/jobs?new=1" className={`${buttonClass('secondary', 'sm')} mt-2`}>
                  Create a job
                </Link>
              </div>
            ) : (
              <ul className="divide-y rounded border">
                {a.jobs.map((j) => (
                  <li key={j.id} className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <Link href={`/jobs?job=${j.id}`} className="min-w-0 truncate font-medium hover:underline">
                        {j.name}
                      </Link>
                      <JobStatusLabel job={j} />
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-fg-3">
                      <Badge>{j.ipVersion}</Badge>
                      {j.record && <Private className="break-all">{j.record.name}</Private>} every {formatInterval(j.intervalSeconds)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <SectionTitle>IP history</SectionTitle>
            {history.length === 0 ? (
              <p className="text-fg-3">No address changes yet.</p>
            ) : (
              <ol className="divide-y rounded border">
                {history.slice(0, 8).map((h) => (
                  <li key={h.id} className="px-3 py-2 text-sm">
                    <span className="break-all">
                      <Private className="text-fg-3">{h.oldIp ?? 'none'}</Private>
                      <span className="mx-1.5 text-fg-3" aria-label="changed to">→</span>
                      <Private>{h.newIp}</Private>
                    </span>
                    <span className="block text-xs text-fg-3">
                      <Private>{h.record.name}</Private>, <Time value={h.changedAt} />
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <SectionTitle>Activity</SectionTitle>
            <LogList logs={logs.slice(0, 10)} />
            <SectionTitle>Setup instructions</SectionTitle>
            <AgentSetup />
          </>
        )}
      </QueryView>
    </SideDrawer>
  );
}
