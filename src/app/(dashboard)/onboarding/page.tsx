'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Play, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import { api, useInvalidate, useJobs, useNotificationSettings, useProviders, useRecords, useZones } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { useConnect } from '@/components/forms/ConnectForm';
import { useJobForm } from '@/components/forms/JobForm';
import { SETUP_STEPS, useSetup } from '@/components/dashboard/setup';
import { Button, buttonClass } from '@/components/ui/button';
import { Badge, JobStatusLabel, PageHeader, Private, RUN, Skeleton, StatusIndicator } from '@/components/ui/display';
import { Checkbox, Field, FormError, Input } from '@/components/ui/form';

const STEPS = [{ id: 'welcome', title: 'Welcome' }, ...SETUP_STEPS, { id: 'finish', title: 'Finished' }];

/** Which step is open is in the URL; whether it is done always comes from what exists. */
export default function OnboardingPage() {
  const [params, setUrl] = useUrlState();
  const { done, next, isLoading } = useSetup();
  const heading = useRef<HTMLHeadingElement>(null);
  const isFresh = !done.connect;
  const wanted = params.get('step');
  const current = STEPS.find((s) => s.id === wanted)?.id ?? (isFresh ? 'welcome' : next ?? 'finish');
  const index = STEPS.findIndex((s) => s.id === current);
  const isDone = (id: string) => (id === 'welcome' ? done.connect || index > 0 : id === 'finish' ? false : done[id as keyof typeof done]);
  const go = (to: number) => setUrl({ step: STEPS[Math.min(STEPS.length - 1, Math.max(0, to))].id });
  const shown = useRef(current);
  useEffect(() => {
    if (shown.current === current) return;
    shown.current = current;
    heading.current?.focus();
  }, [current]);

  if (isLoading) {
    return (
      <>
        <PageHeader title="Set up PulseDNS" />
        <Skeleton className="h-96" />
      </>
    );
  }
  const nav = { back: () => go(index - 1), next: () => go(index + 1), isDone: isDone(current) };
  return (
    <>
      <PageHeader title="Set up PulseDNS" />
      <div className="grid items-start gap-6 lg:grid-cols-[232px_minmax(0,640px)]">
        <nav aria-label="Setup steps" className="min-w-0">
          <p className="mb-2 text-fg-2 lg:hidden">
            Step {index + 1} of {STEPS.length}: {STEPS[index].title}
          </p>
          <div className="flex gap-1 lg:hidden" aria-hidden>
            {STEPS.map((s, i) => (
              <span key={s.id} className={clsx('h-1.5 flex-1 rounded-full', i === index ? 'bg-primary-text' : isDone(s.id) ? 'bg-ok' : 'bg-line-strong')} />
            ))}
          </div>
          <ol className="hidden space-y-0.5 lg:block">
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <button
                  onClick={() => go(i)}
                  aria-current={i === index ? 'step' : undefined}
                  className={clsx('flex min-h-[38px] w-full items-center gap-3 rounded px-3 text-left font-medium transition-colors', i === index ? 'bg-hover text-fg' : 'text-fg-2 hover:text-fg')}
                >
                  <span className={clsx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs', isDone(s.id) ? 'border-ok text-ok-text' : 'border-line-strong')}>
                    {isDone(s.id) ? <Check className="h-3.5 w-3.5" aria-hidden /> : i + 1}
                  </span>
                  {s.title}
                  {isDone(s.id) && <span className="sr-only">(done)</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <section aria-labelledby="step-title" className="min-w-0 rounded-lg border bg-surface p-5 sm:p-8">
          <h2 id="step-title" ref={heading} tabIndex={-1} className="mb-1 text-xl font-semibold outline-none">
            {TITLES[current]}
          </h2>
          {current === 'welcome' && <Welcome {...nav} />}
          {current === 'connect' && <Connect {...nav} />}
          {current === 'sync' && <Sync {...nav} />}
          {current === 'select' && <SelectRecords {...nav} />}
          {current === 'job' && <CreateJob {...nav} />}
          {current === 'test' && <TestRun {...nav} />}
          {current === 'notify' && <Notify {...nav} />}
          {current === 'finish' && <Finish next={next} onOpen={(id) => setUrl({ step: id })} />}
        </section>
      </div>
    </>
  );
}

const TITLES: Record<string, string> = {
  welcome: 'Welcome to PulseDNS',
  connect: 'Connect Cloudflare',
  sync: 'Sync your domains',
  select: 'Choose the records to keep up to date',
  job: 'Create a job',
  test: 'Test an update',
  notify: 'Get notified on Discord',
  finish: 'Setup overview',
};

type Nav = { back: () => void; next: () => void; isDone: boolean };

function Footer({ back, next, isDone, action, skippable }: Nav & { action?: React.ReactNode; skippable?: boolean }) {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2 border-t pt-5">
      <Button icon={ArrowLeft} onClick={back}>
        Back
      </Button>
      <span className="ml-auto flex flex-wrap gap-2">
        {skippable && !isDone && (
          <Button variant="ghost" onClick={next}>
            Skip this step
          </Button>
        )}
        {action}
        {isDone && (
          <Button variant="primary" onClick={next}>
            Next
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
        )}
      </span>
    </div>
  );
}
const Lead = ({ children }: { children: React.ReactNode }) => <p className="mb-6 max-w-[62ch] text-fg-2">{children}</p>;

function Welcome({ next }: Nav) {
  return (
    <>
      <Lead>When your internet provider changes your address, PulseDNS notices and updates your DNS records, so your domain keeps pointing home.</Lead>
      <p className="font-medium">You need</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-2">
        <li>a domain that uses Cloudflare DNS</li>
        <li>a Cloudflare API token that may edit its DNS</li>
      </ul>
      <p className="mt-4 text-fg-2">You can leave at any point. Setup continues where you stopped.</p>
      <div className="mt-8 flex flex-wrap justify-end gap-2 border-t pt-5">
        <Link href="/" className={buttonClass('ghost')}>
          Not now
        </Link>
        <Button variant="primary" onClick={next}>
          Start setup
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </>
  );
}

function Connect(nav: Nav) {
  const provider = useProviders().data?.connectedProviders[0];
  const { form, button } = useConnect(undefined, nav.next);
  return (
    <>
      <Lead>PulseDNS reads your domains with this token and changes only the records you choose.</Lead>
      {provider ? (
        <div className="rounded border p-4">
          <StatusIndicator tone={provider.status === 'CONNECTED' ? 'ok' : 'bad'}>{provider.name}: {provider.status === 'CONNECTED' ? 'connected' : 'not working'}</StatusIndicator>
          <p className="mt-1 text-sm text-fg-3">
            To replace the token, open <Link href="/integrations" className="underline">Integrations</Link>.
          </p>
        </div>
      ) : (
        form
      )}
      <Footer {...nav} action={!provider && button} />
    </>
  );
}

function Sync(nav: Nav) {
  const zones = useZones().data ?? [];
  const invalidate = useInvalidate();
  const { busy, error, submit } = useSubmit();
  const sync = () =>
    submit(async () => {
      await api('/api/zones', 'POST');
      await invalidate('zones', 'records');
    });
  return (
    <>
      <Lead>Domains and their A and AAAA records are copied from Cloudflare. Syncing again updates them and never creates duplicates.</Lead>
      {zones.length > 0 ? (
        <ul className="divide-y rounded border">
          {zones.map((z) => (
            <li key={z.id} className="flex justify-between gap-4 px-4 py-2.5">
              <Private className="min-w-0 break-all">{z.name}</Private>
              <span className="whitespace-nowrap text-sm text-fg-3">{z._count.records} records</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>No domains yet. If a sync finds none, check that the token may read your zones.</p>
      )}
      <div className="mt-3">
        <FormError>{error}</FormError>
      </div>
      <Footer
        {...nav}
        action={
          <Button icon={RefreshCw} variant={zones.length ? 'secondary' : 'primary'} loading={busy} onClick={sync}>
            {zones.length ? 'Sync again' : 'Sync domains'}
          </Button>
        }
      />
    </>
  );
}

function SelectRecords(nav: Nav) {
  const records = useRecords().data ?? [];
  const invalidate = useInvalidate();
  const { mask } = usePrefs();
  const { busy, error, submit } = useSubmit();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const isOn = (r: { id: string; isManaged: boolean }) => picked[r.id] ?? r.isManaged;
  const changed = records.filter((r) => isOn(r) !== r.isManaged);
  const save = () =>
    submit(async () => {
      for (const r of changed) await api('/api/records', 'PATCH', { id: r.id, isManaged: isOn(r) });
      await invalidate('records', 'zones');
      setPicked({});
      if (records.some(isOn)) nav.next();
    });
  return (
    <>
      <Lead>Select the names that should follow your changing address. Nothing changes in DNS yet.</Lead>
      {records.length === 0 ? (
        <p>
          Your domains have no A or AAAA records. <Link href="/records?new=1" className="underline">Create one</Link>, then come back.
        </p>
      ) : (
        <ul className="max-h-80 divide-y overflow-y-auto rounded border px-4" tabIndex={-1}>
          {records.map((r) => (
            <li key={r.id}>
              <Checkbox
                label={
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 break-all font-mono text-sm">{mask(r.name)}</span>
                    <Badge>{r.type}</Badge>
                  </span>
                }
                hint={`Now ${mask(r.content)}`}
                checked={isOn(r)}
                onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <FormError>{error}</FormError>
      </div>
      <Footer {...nav} isDone={nav.isDone && changed.length === 0} action={changed.length > 0 && <Button variant="primary" loading={busy} onClick={save}>Save selection</Button>} />
    </>
  );
}

function CreateJob(nav: Nav) {
  const jobs = useJobs().data ?? [];
  const waiting = (useRecords().data ?? []).filter((r) => r.isManaged && r.jobs.length === 0);
  const [round, setRound] = useState(0);
  return (
    <>
      <Lead>A job checks an address on a schedule and writes it to one record. Create one for every record you chose.</Lead>
      {jobs.length > 0 && (
        <ul className="mb-6 divide-y rounded border">
          {jobs.map((j) => (
            <li key={j.id} className="flex items-center justify-between gap-4 px-4 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-medium">{j.name}</span>
                <Private className="block truncate text-sm text-fg-3">{j.record.name}</Private>
              </span>
              <JobStatusLabel job={j} />
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 0 || jobs.length === 0 ? (
        <JobFields key={round} recordId={waiting[0]?.id} nav={nav} onCreated={() => (waiting.length > 1 ? setRound(round + 1) : nav.next())} />
      ) : (
        <>
          <p className="text-fg-2">Every record you chose has a job.</p>
          <Footer {...nav} />
        </>
      )}
    </>
  );
}

function JobFields({ recordId, nav, onCreated }: { recordId?: string; nav: Nav; onCreated: () => void }) {
  const { form, button } = useJobForm({ recordId, onDone: onCreated });
  return (
    <>
      {form}
      <Footer {...nav} action={button} />
    </>
  );
}

function TestRun(nav: Nav) {
  const jobs = useJobs().data ?? [];
  const invalidate = useInvalidate();
  const { mask } = usePrefs();
  const { busy, error, submit } = useSubmit();
  const [result, setResult] = useState<{ status: string; message: string } | null>(null);
  const job = jobs.find((j) => j.enabled && j.status !== 'SUCCESS') ?? jobs.find((j) => j.enabled) ?? jobs[0];
  const run = () =>
    submit(async () => {
      setResult(null);
      setResult(await api(`/api/jobs/${job.id}/run`, 'POST'));
      await invalidate('jobs', 'records');
    });
  return (
    <>
      <Lead>Run a job now. This detects the address and writes it to the record at Cloudflare, exactly as the schedule will.</Lead>
      {!job ? (
        <p>Create a job first.</p>
      ) : (
        <div className="rounded border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">{job.name}</p>
              <Private className="break-all text-sm text-fg-3">{job.record.name}</Private>
            </div>
            <Button icon={Play} variant={nav.isDone ? 'secondary' : 'primary'} loading={busy} onClick={run}>
              Run test
            </Button>
          </div>
          <div aria-live="polite">
            {result && (
              <div className="mt-4 border-t pt-4">
                <StatusIndicator tone={RUN[result.status as keyof typeof RUN]?.tone ?? 'waiting'}>{RUN[result.status as keyof typeof RUN]?.label ?? 'Waiting for an address'}</StatusIndicator>
                <p className="mt-1 break-words text-sm text-fg-2">{mask(result.message)}</p>
                {result.status === 'FAILED' && <p className="mt-1 text-sm text-fg-2">Fix the cause and run the test again. Nothing was changed in DNS.</p>}
              </div>
            )}
          </div>
          {error && <div className="mt-3"><FormError>{error}</FormError></div>}
        </div>
      )}
      <Footer {...nav} />
    </>
  );
}

function Notify(nav: Nav) {
  const settings = useNotificationSettings().data;
  const invalidate = useInvalidate();
  const { busy, error, submit } = useSubmit();
  const [webhookUrl, setUrl] = useState('');
  return (
    <>
      <Lead>Optional. PulseDNS can post address changes and failures to a Discord channel. You can add this later.</Lead>
      {settings?.isConfigured ? (
        <StatusIndicator tone="ok">A webhook is saved</StatusIndicator>
      ) : (
        <form
          id="onboarding-webhook"
          onSubmit={(e) => {
            e.preventDefault();
            submit(async () => {
              await api('/api/notifications/test', 'POST', { webhookUrl });
              await api('/api/notifications/settings', 'PATCH', { webhookUrl, enabled: true });
              await invalidate('notification-settings');
              nav.next();
            });
          }}
          className="space-y-4"
        >
          <Field label="Discord webhook URL" hint="A test message is sent before the URL is saved.">
            {(p) => <Input {...p} type="url" required autoComplete="off" className="font-mono text-sm" placeholder="https://discord.com/api/webhooks/…" value={webhookUrl} onChange={(e) => setUrl(e.target.value)} />}
          </Field>
          <FormError>{error}</FormError>
        </form>
      )}
      <Footer
        {...nav}
        skippable
        action={
          !settings?.isConfigured && (
            <Button type="submit" form="onboarding-webhook" variant="primary" loading={busy}>
              Test and save
            </Button>
          )
        }
      />
    </>
  );
}

function Finish({ next, onOpen }: { next: string | null; onOpen: (id: string) => void }) {
  const { done } = useSetup();
  const missing = SETUP_STEPS.filter((s) => !s.optional && !done[s.id]);
  return (
    <>
      <Lead>{missing.length ? 'Some steps are still open. DNS is not updated automatically until they are done.' : 'Setup is complete. PulseDNS checks your address on schedule, also when this page is closed.'}</Lead>
      <ul className="divide-y rounded border">
        {SETUP_STEPS.map((s) => (
          <li key={s.id} className="flex min-h-[48px] items-center justify-between gap-4 px-4 py-2">
            <StatusIndicator tone={done[s.id] ? 'ok' : 'neutral'} className="!text-base">
              {s.title}: {done[s.id] ? 'done' : s.optional ? 'not set up' : 'open'}
            </StatusIndicator>
            {!done[s.id] && (
              <Button size="sm" onClick={() => onOpen(s.id)}>
                Open
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-8 flex justify-end gap-2 border-t pt-5">
        {missing.length > 0 && next && (
          <Button onClick={() => onOpen(missing[0].id)}>Continue setup</Button>
        )}
        <Link href="/" className={buttonClass('primary')}>
          Open the overview
        </Link>
      </div>
    </>
  );
}
