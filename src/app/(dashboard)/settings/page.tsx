'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Activity, Bell, EyeOff, Info, LocateFixed, LogOut, Network, Palette, Play, Radio, Server, Shield, SlidersHorizontal, Stethoscope, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { api, useInvalidate, useIpDetection, useSettings, useStats, type IpDetection } from '@/lib/queries';
import { formatInterval, formatMs } from '@/lib/format';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePersisted } from '@/lib/use-persisted';
import { usePrefs } from '@/components/Providers';
import { SaveBar, timezones, useDraft } from '@/components/forms/draft';
import { Button, CopyButton } from '@/components/ui/button';
import { Details, PageHeader, Panel, Private, QueryView, Skeleton, StatusIndicator, Time, textLink } from '@/components/ui/display';
import { Field, Input, RadioGroup, SearchInput, Select, Switch, Textarea } from '@/components/ui/form';

type Settings = Record<string, any>;
type Section = { id: string; label: string; icon: LucideIcon; description: string; finds: string[] };

/** `finds` lists what each section contains, for the settings search. */
const SECTIONS: Section[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, description: 'Name and timezone of this dashboard.', finds: ['Dashboard name', 'Timezone'] },
  { id: 'appearance', label: 'Appearance', icon: Palette, description: 'How PulseDNS looks in this browser.', finds: ['Theme', 'Dark theme', 'Light theme', 'Sidebar'] },
  { id: 'ddns', label: 'DDNS engine', icon: Server, description: 'Defaults for new jobs.', finds: ['Default check interval'] },
  { id: 'network', label: 'Network', icon: Network, description: 'Outgoing requests to find your address.', finds: ['Request timeout'] },
  { id: 'detection', label: 'IP detection', icon: LocateFixed, description: 'Services that tell PulseDNS its public address.', finds: ['IPv4 mirrors', 'IPv6 mirrors', 'Test detection'] },
  { id: 'privacy', label: 'Privacy', icon: EyeOff, description: 'Hide addresses while sharing your screen.', finds: ['Privacy mode', 'Hide domain names'] },
  { id: 'security', label: 'Homelab settings', icon: Shield, description: 'How PulseDNS is meant to be exposed, and what protects it.', finds: ['Access boundary', 'Trusted hosts', 'Credential encryption', 'Agent tokens', 'Sign out'] },
  { id: 'system', label: 'System health', icon: Activity, description: 'State of the scheduler and the database.', finds: ['Scheduler', 'Heartbeat', 'Database', 'Stored data'] },
  { id: 'diagnostics', label: 'Diagnostics', icon: Stethoscope, description: 'Check each part of the system on request.', finds: ['Run checks', 'Copy report'] },
  { id: 'about', label: 'About', icon: Info, description: 'Version and links.', finds: ['Version', 'Node.js', 'Documentation'] },
];
const ELSEWHERE = [
  { href: '/agents', label: 'Remote agents', icon: Radio, finds: ['Agent tokens', 'Agent setup'] },
  { href: '/notifications', label: 'Notifications', icon: Bell, finds: ['Discord webhook', 'Digest', 'Quiet hours'] },
];

const mirrorError = (value: string) => {
  const urls = value.split(',').map((u) => u.trim()).filter(Boolean);
  if (!urls.length) return 'Enter at least one URL.';
  const bad = urls.find((u) => !/^https?:\/\//i.test(u) || !URL.canParse(u));
  return bad ? `“${bad}” is not an http(s) URL.` : null;
};

/** What the API would refuse, said next to the field. */
function validate(v: Settings): Record<string, string | null> {
  const number = (n: any, min: number, max: number, unit: string) => (Number.isInteger(n) && n >= min && n <= max ? null : `Enter a whole number from ${min} to ${max} ${unit}.`);
  return {
    dashboardName: !v.dashboardName?.trim() ? 'Enter a name.' : null,
    defaultInterval: number(v.defaultInterval, 30, 2592000, 'seconds'),
    requestTimeoutSec: number(v.requestTimeoutSec, 2, 60, 'seconds'),
    ipv4SourceUrls: mirrorError(v.ipv4SourceUrls ?? ''),
    ipv6SourceUrls: mirrorError(v.ipv6SourceUrls ?? ''),
  };
}

export default function SettingsPage() {
  const query = useSettings();
  return (
    <>
      <PageHeader title="Settings" />
      <QueryView query={query} what="settings" loading={<Skeleton className="h-96" />}>
        {(data) => <SettingsBody saved={data.settings} system={data.system} />}
      </QueryView>
    </>
  );
}

function SettingsBody({ saved, system }: { saved: Settings; system: Record<string, any> }) {
  const [params, setUrl] = useUrlState();
  const [search, setSearch] = useState('');
  const invalidate = useInvalidate();
  const { value, changed, isDirty, set, reset } = useDraft(saved);
  const errors = validate(value);
  const section = SECTIONS.find((s) => s.id === params.get('tab')) ?? SECTIONS[0];
  const needle = search.trim().toLowerCase();
  const matches = (s: { label: string; finds: string[] }) => s.finds.filter((f) => f.toLowerCase().includes(needle) || s.label.toLowerCase().includes(needle));
  const open = (tab: string) => {
    setUrl({ tab });
    setSearch('');
  };
  const save = async () => {
    await api('/api/settings', 'PATCH', changed);
    await invalidate('settings');
    reset();
  };
  const field = { value, set, errors };

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[232px_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3 lg:sticky lg:top-[calc(var(--header-height)+28px)]">
        <SearchInput label="Search settings" value={search} onChange={setSearch} />
        {needle ? (
          <ul aria-label="Search results" className="space-y-0.5">
            {[
              ...SECTIONS.flatMap((s) => matches(s).map((f) => ({ key: s.id + f, text: f, where: s.label, go: () => open(s.id), href: null as string | null }))),
              ...ELSEWHERE.flatMap((s) => matches(s).map((f) => ({ key: s.href + f, text: f, where: s.label, go: () => {}, href: s.href as string | null }))),
            ].map((r) => {
              const body = (
                <>
                  <span className="block font-medium">{r.text}</span>
                  <span className="block text-sm text-fg-3">{r.where}</span>
                </>
              );
              const style = 'block w-full rounded px-3 py-2 text-left hover:bg-hover';
              return <li key={r.key}>{r.href ? <Link href={r.href} className={style}>{body}</Link> : <button onClick={r.go} className={style}>{body}</button>}</li>;
            })}
            {![...SECTIONS, ...ELSEWHERE].some((s) => matches(s).length) && <li className="px-3 py-2 text-fg-2">No setting matches “{search.trim()}”.</li>}
          </ul>
        ) : (
          <>
            <div className="lg:hidden">
              <Field label="Section">
                {(p) => (
                  <Select {...p} value={section.id} onChange={(e) => open(e.target.value)}>
                    {SECTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <nav aria-label="Settings sections" className="hidden space-y-0.5 lg:block">
              {SECTIONS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => open(id)}
                  aria-current={section.id === id ? 'page' : undefined}
                  className={clsx('flex h-9 w-full items-center gap-3 rounded px-3 text-left font-medium transition-colors', section.id === id ? 'bg-hover text-fg' : 'text-fg-2 hover:text-fg')}
                >
                  <Icon className={clsx('h-4 w-4 shrink-0', section.id === id && 'text-primary-text')} aria-hidden />
                  {label}
                </button>
              ))}
              <hr className="!my-3" />
              {ELSEWHERE.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} className="flex h-9 items-center gap-3 rounded px-3 font-medium text-fg-2 hover:text-fg">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  {label}
                </Link>
              ))}
            </nav>
          </>
        )}
      </div>

      <div className="min-w-0 max-w-3xl space-y-4">
        <Panel title={section.label} description={section.description}>
          {section.id === 'general' && <General {...field} />}
          {section.id === 'appearance' && <Appearance />}
          {section.id === 'ddns' && (
            <Field label="Default check interval (seconds)" error={errors.defaultInterval} hint={`New jobs start with ${Number.isInteger(value.defaultInterval) ? `one check every ${formatInterval(value.defaultInterval)}` : 'this interval'}. Existing jobs keep their own.`} className="max-w-xs">
              {(p) => <Input {...p} type="number" min={30} value={value.defaultInterval} onChange={(e) => set({ defaultInterval: e.target.value === '' ? '' : Number(e.target.value) })} />}
            </Field>
          )}
          {section.id === 'network' && (
            <Field label="Request timeout (seconds)" error={errors.requestTimeoutSec} hint="How long to wait for one detection service before trying the next." className="max-w-xs">
              {(p) => <Input {...p} type="number" min={2} max={60} value={value.requestTimeoutSec} onChange={(e) => set({ requestTimeoutSec: e.target.value === '' ? '' : Number(e.target.value) })} />}
            </Field>
          )}
          {section.id === 'detection' && <Detection {...field} />}
          {section.id === 'privacy' && <Privacy />}
          {section.id === 'security' && <Homelab />}
          {section.id === 'system' && <SystemHealth system={system} />}
          {section.id === 'diagnostics' && <Diagnostics system={system} />}
          {section.id === 'about' && <About system={system} />}
        </Panel>
        <SaveBar isDirty={isDirty} isInvalid={Object.values(errors).some(Boolean)} onSave={save} onCancel={reset} />
      </div>
    </div>
  );
}

type FieldProps = { value: Settings; set: (patch: Settings) => void; errors: Record<string, string | null> };

function General({ value, set, errors }: FieldProps) {
  return (
    <div className="max-w-md space-y-5">
      <Field label="Dashboard name" error={errors.dashboardName} hint="Shown in the browser tab and the breadcrumb.">
        {(p) => <Input {...p} maxLength={60} value={value.dashboardName} onChange={(e) => set({ dashboardName: e.target.value })} />}
      </Field>
      <Field label="Timezone" hint="Used for every date and time in the dashboard. Discord messages have their own setting.">
        {(p) => (
          <Select {...p} value={value.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {timezones(value.timezone).map((tz) => (
              <option key={tz}>{tz}</option>
            ))}
          </Select>
        )}
      </Field>
    </div>
  );
}

function Appearance() {
  const { theme, setTheme } = usePrefs();
  const [sidebar, setSidebar] = usePersisted<'expanded' | 'collapsed'>('pulsedns_sidebar', 'expanded');
  return (
    <div className="space-y-6">
      <RadioGroup
        label="Theme"
        value={theme}
        onChange={setTheme}
        className="sm:grid-cols-3"
        options={[
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
          { value: 'system', label: 'Match system' },
        ]}
      />
      <Switch label="Compact sidebar" hint="Show icons only on wide screens." checked={sidebar === 'collapsed'} onChange={(on) => setSidebar(on ? 'collapsed' : 'expanded')} />
      <p className="text-sm text-fg-3">Saved in this browser as soon as you choose.</p>
    </div>
  );
}

function Detection({ value, set, errors }: FieldProps) {
  const query = useIpDetection();
  const row = (label: string, ip: string | null | undefined, service?: string, ms?: number, error?: string) => (
    <li className="px-3 py-2.5 text-sm">
      <StatusIndicator tone={ip ? 'ok' : 'neutral'}>{label}</StatusIndicator>
      <span className="ml-3 break-all">{ip ? <Private>{ip}</Private> : <span className="text-fg-2">{error || 'Not available'}</span>}</span>
      {ip && <span className="block pl-[22px] text-fg-3">{service}, {formatMs(ms)}</span>}
    </li>
  );
  return (
    <div className="space-y-5">
      <Field label="IPv4 mirrors" error={errors.ipv4SourceUrls} hint="URLs that answer with the caller's address as plain text, separated by commas. They are tried in this order.">
        {(p) => <Textarea {...p} rows={3} spellCheck={false} value={value.ipv4SourceUrls} onChange={(e) => set({ ipv4SourceUrls: e.target.value })} />}
      </Field>
      <Field label="IPv6 mirrors" error={errors.ipv6SourceUrls}>
        {(p) => <Textarea {...p} rows={2} spellCheck={false} value={value.ipv6SourceUrls} onChange={(e) => set({ ipv6SourceUrls: e.target.value })} />}
      </Field>
      <div className="border-t pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 text-fg-2">Test uses the saved mirrors.</p>
          <Button icon={LocateFixed} loading={query.isFetching} onClick={() => query.refetch()}>
            Test detection
          </Button>
        </div>
        {query.error && <p role="alert" className="mt-3 text-sm text-bad-text">{(query.error as Error).message}</p>}
        {query.data && (
          <ul className="mt-3 divide-y rounded border">
            {row('IPv4', query.data.ipv4, query.data.ipv4Service, query.data.ipv4LatencyMs, query.data.ipv4Error)}
            {row('IPv6', query.data.ipv6, query.data.ipv6Service, query.data.ipv6LatencyMs, query.data.ipv6Error)}
          </ul>
        )}
      </div>
    </div>
  );
}

function Privacy() {
  const { isPrivate, setPrivate, hideDomains, setHideDomains } = usePrefs();
  return (
    <div className="space-y-5">
      <Switch label="Privacy mode" hint="Masks IPv4 and IPv6 addresses everywhere, also in log text and messages." checked={isPrivate} onChange={setPrivate} />
      <Switch label="Hide domain names too" hint="Applies while privacy mode is on." checked={hideDomains} onChange={setHideDomains} />
      <ul className="list-disc space-y-1 border-t pl-5 pt-5 text-sm text-fg-2">
        <li>Copy buttons for addresses are turned off while they are masked.</li>
        <li>CSV exports and copied events contain the masked text.</li>
        <li>Form fields show real values, because you need them to edit.</li>
        <li>This hides text on screen. The server still sends the values to the browser, so it does not protect against someone who can use this dashboard.</li>
      </ul>
    </div>
  );
}

function Homelab() {
  const items: [string, React.ReactNode][] = [
    ['Access boundary', <>Everything except the health check and agent reports needs the password in <code className="font-mono text-sm">ADMIN_PASSWORD</code>. Changing it signs every browser out. Use HTTPS outside your own network.</>],
    ['Trusted hosts', <>PulseDNS answers only under local addresses, .local and .home.arpa names. List any other host name in the <code className="font-mono text-sm">TRUSTED_HOSTS</code> environment variable.</>],
    ['Credential encryption', <>The Cloudflare token and the Discord webhook are stored with AES-256-GCM. The key is <code className="font-mono text-sm">ENCRYPTION_KEY</code>. Back it up, because stored credentials cannot be read without it.</>],
    ['Agent tokens', <>Each agent has its own token, stored as a hash. Revoke one under <Link href="/agents" className={textLink}>Remote agents</Link>.</>],
  ];
  const { busy, submit } = useSubmit();
  const signOut = () =>
    submit(async () => {
      await api('/api/auth/logout', 'POST');
      window.location.assign('/login');
    });
  return (
    <>
      <dl className="divide-y">
        {items.map(([term, text]) => (
          <div key={term} className="py-4 first:pt-0 last:pb-0">
            <dt className="font-medium">{term}</dt>
            <dd className="mt-1 max-w-[70ch] text-fg-2">{text}</dd>
          </div>
        ))}
      </dl>
      <Button icon={LogOut} loading={busy} onClick={signOut} className="mt-5">
        Sign out
      </Button>
    </>
  );
}

function SystemHealth({ system }: { system: Record<string, any> }) {
  const live = useStats().data?.metrics;
  const isActive = (live?.workerStatus ?? system.workerStatus) === 'active';
  const heartbeat = live?.lastHeartbeat ?? system.lastHeartbeat;
  const n = (v: number) => v.toLocaleString('en');
  return (
    <Details
      items={[
        ['Scheduler', <StatusIndicator key="w" tone={isActive ? 'ok' : heartbeat ? 'bad' : 'neutral'}>{isActive ? 'Running' : heartbeat ? 'Stopped' : 'Not started'}</StatusIndicator>],
        ['Last heartbeat', <Time key="h" value={heartbeat} />],
        ['Database', <StatusIndicator key="d" tone={system.database === 'connected' ? 'ok' : 'bad'}>{system.database === 'connected' ? 'Connected' : system.database}</StatusIndicator>],
        ['Domains', n(system.stats.zones)],
        ['DNS records', n(system.stats.records)],
        ['DDNS jobs', n(system.stats.jobs)],
        ['Recorded runs', n(system.stats.executions)],
      ]}
    />
  );
}

type Check = { name: string; ok: boolean; detail: string; ms: number };

function Diagnostics({ system }: { system: Record<string, any> }) {
  const [checks, setChecks] = useState<Check[]>([]);
  const { busy, submit } = useSubmit();
  const providers = useStats().data?.connectedProviders ?? [];
  const { mask } = usePrefs();
  const run = () =>
    submit(async () => {
      setChecks([]);
      const check = async (name: string, work: () => Promise<{ ok: boolean; detail: string }>) => {
        const start = performance.now();
        const result = await work().catch((err: Error) => ({ ok: false, detail: err.message }));
        setChecks((all) => [...all, { name, ...result, ms: performance.now() - start }]);
      };
      await check('Application and database', async () => {
        const h = await api('/api/health');
        return { ok: h.status === 'healthy' || h.status === 'ok', detail: `Status ${h.status}` };
      });
      await check('Scheduler', async () => {
        const s = await api('/api/dashboard/stats');
        const ok = s.metrics.workerStatus === 'active';
        return { ok, detail: ok ? 'Heartbeat is recent' : 'No recent heartbeat. Check ENABLE_WORKER and the container log.' };
      });
      await check('Public address', async () => {
        const ip = await api<IpDetection>('/api/ip/detect');
        const found = [ip.ipv4 && 'IPv4', ip.ipv6 && 'IPv6'].filter(Boolean);
        return { ok: found.length > 0, detail: found.length ? `Found ${found.join(' and ')}` : 'No detection service answered' };
      });
      for (const p of providers) {
        await check(p.name, async () => {
          const r = await api(`/api/providers/${p.id}`, 'POST');
          return { ok: !!r.success, detail: r.message ?? '' };
        });
      }
    });
  const report = [
    `PulseDNS ${system.version}, Node.js ${system.nodeVersion}, ${system.platform}`,
    ...checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail} (${Math.round(c.ms)} ms)`),
  ].join('\n');
  return (
    <div className="space-y-4">
      <p className="text-fg-2">Checks the database, the scheduler, address detection and each connected provider. Nothing is changed in DNS.</p>
      <div className="flex gap-2">
        <Button icon={Play} variant="primary" loading={busy} onClick={run}>
          Run checks
        </Button>
        {checks.length > 0 && !busy && <CopyButton value={mask(report)} label="Copy report" />}
      </div>
      <ul aria-live="polite" className={clsx('divide-y', checks.length > 0 && 'rounded border')}>
        {checks.map((c) => (
          <li key={c.name} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2.5">
            <StatusIndicator tone={c.ok ? 'ok' : 'bad'}>
              {c.name}: {c.ok ? 'passed' : 'failed'}
            </StatusIndicator>
            <span className="text-sm text-fg-3">{formatMs(c.ms)}</span>
            <span className="w-full break-words pl-[22px] text-sm text-fg-2">{mask(c.detail)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const REPO = 'https://github.com/sudo-baoz/DDNS-Dashbroad';

function About({ system }: { system: Record<string, any> }) {
  return (
    <>
      <Details items={[['PulseDNS', `v${system.version}`], ['Node.js', system.nodeVersion], ['Platform', system.platform]]} />
      <ul className="mt-5 flex flex-wrap gap-x-6 gap-y-2 border-t pt-5">
        {[
          ['Source code', REPO],
          ['Agent documentation', `${REPO}/blob/main/docs/REMOTE-AGENT.md`],
          ['Report a problem', `${REPO}/issues`],
        ].map(([label, href]) => (
          <li key={href}>
            <a href={href} target="_blank" rel="noreferrer" className={textLink}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
