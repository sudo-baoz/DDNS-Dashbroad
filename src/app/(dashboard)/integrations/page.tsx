'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ExternalLink, KeyRound, Plug, RefreshCw, Unplug } from 'lucide-react';
import { api, useInvalidate, useProviders, useStats, type Provider } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';
import { useUrlState } from '@/lib/use-url-state';
import { usePrefs } from '@/components/Providers';
import { ConnectDialog } from '@/components/forms/ConnectForm';
import { Button } from '@/components/ui/button';
import { PageHeader, Panel, QueryView, StatusIndicator, Time, textLink } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';

export default function IntegrationsPage() {
  const [params, setUrl] = useUrlState();
  const query = useProviders();
  const stats = useStats().data;
  const invalidate = useInvalidate();
  const toast = useToast();
  const { mask } = usePrefs();
  const [connecting, setConnecting] = useState<{ existing?: Provider; key: number } | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [toDisconnect, setToDisconnect] = useState<Provider | null>(null);
  const test = useSubmit();
  const remove = useSubmit();
  const connect = (existing?: Provider) => {
    setConnecting({ existing, key: Date.now() });
    setOpen(true);
  };
  const wanted = params.get('connect');
  useEffect(() => {
    if (!wanted) return;
    connect();
    setUrl({ connect: null });
  }, [wanted, setUrl]);

  const jobsOf = (p: Provider) => stats?.jobs.filter((j) => j.record.providerId === p.id) ?? [];
  const runTest = (p: Provider) =>
    test.submit(async () => {
      try {
        const result = await api(`/api/providers/${p.id}`, 'POST');
        if (result.success) toast.success(result.message || 'The connection works.');
        else toast.error(result.message || 'The connection test failed.');
      } catch (err: any) {
        toast.error(err.message);
      }
      await invalidate('providers');
    });

  return (
    <>
      <PageHeader title="Integrations" description="Accounts that host your DNS. Credentials are encrypted before they are stored." />
      <QueryView query={query} what="integrations">
        {({ connectedProviders, catalog }) => {
          const upcoming = catalog.filter((c) => c.status !== 'active');
          const available = catalog.filter((c) => c.status === 'active' && !connectedProviders.some((p) => p.provider === c.id));
          return (
            <>
              {connectedProviders.map((p) => {
                const meta = catalog.find((c) => c.id === p.provider);
                const isDown = stats?.connectedProviders.find((x) => x.id === p.id)?.isDown;
                const isUp = p.status === 'CONNECTED' && !isDown;
                return (
                  <section key={p.id} aria-label={p.name} className="rounded-lg border bg-surface">
                    <div className="flex flex-wrap items-start justify-between gap-4 p-5">
                      <div className="min-w-0">
                        <h2 className="flex flex-wrap items-center gap-x-3 text-lg font-semibold">
                          {meta?.name ?? p.provider}
                          <StatusIndicator tone={isUp ? 'ok' : 'bad'}>{isUp ? 'Connected' : 'Disconnected'}</StatusIndicator>
                        </h2>
                        <p className="text-fg-2">{p.name}</p>
                        {!isUp && <p className="mt-2 break-words border-l-2 border-bad pl-3 text-sm">{mask((isDown && p.status === 'CONNECTED' ? 'The provider API has stopped responding.' : p.statusMessage) || 'The last connection test failed.')}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button icon={RefreshCw} loading={test.busy} onClick={() => runTest(p)}>
                          Test connection
                        </Button>
                        <Button icon={KeyRound} variant={isUp ? 'secondary' : 'primary'} onClick={() => connect(p)}>
                          Replace token
                        </Button>
                        <Button icon={Unplug} variant="ghost" onClick={() => setToDisconnect(p)}>
                          Disconnect
                        </Button>
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-px border-t bg-line md:grid-cols-4">
                      {[
                        ['Domains', <Link key="d" href="/domains" className="hover:underline">{p._count?.zones ?? '—'}</Link>],
                        ['DNS records', <Link key="r" href="/records" className="hover:underline">{p._count?.records ?? '—'}</Link>],
                        ['Related jobs', <Link key="j" href="/jobs" className="hover:underline">{stats ? jobsOf(p).length : '—'}</Link>],
                        ['Last checked', <Time key="t" value={p.lastVerifiedAt} />],
                      ].map(([label, value], i) => (
                        <div key={i} className="bg-surface px-5 py-3.5 [&:nth-last-child(2)]:max-md:rounded-bl-lg md:first:rounded-bl-lg last:rounded-br-lg">
                          <dt className="text-sm text-fg-3">{label}</dt>
                          <dd className="text-lg font-medium tabular-nums">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                );
              })}

              {available.length > 0 && (
                <Panel title="Available" flush>
                  <ul className="divide-y">
                    {available.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-5">
                        <div className="min-w-0 max-w-[60ch]">
                          <h3 className="font-medium">{c.name}</h3>
                          <p className="text-fg-2">Reads your domains and updates their A and AAAA records with a scoped API token.</p>
                          {c.website !== '#' && (
                            <a href={c.website} target="_blank" rel="noreferrer" className={`${textLink} text-sm`}>
                              Website <ExternalLink className="inline h-3.5 w-3.5" aria-label="(opens in a new tab)" />
                            </a>
                          )}
                        </div>
                        <Button variant="primary" icon={Plug} onClick={() => connect()}>
                          Connect account
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Panel>
              )}

              <details className="group rounded-lg border">
                <summary className="flex min-h-[52px] list-none items-center gap-3 rounded-lg px-4 py-3 hover:bg-hover/50 sm:px-5 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <span className="font-medium">Not supported yet</span>
                    <span className="block text-sm text-fg-3">{upcoming.length} providers are planned and cannot be connected today</span>
                  </span>
                  <ChevronDown className="ml-auto h-4 w-4 shrink-0 text-fg-3 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <ul className="grid gap-x-8 border-t px-4 py-2 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
                  {upcoming.map((c) => (
                    <li key={c.id} className="py-2">
                      <span className="text-fg-2">{c.name}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          );
        }}
      </QueryView>
      {connecting && <ConnectDialog key={connecting.key} existing={connecting.existing} isOpen={isOpen} onClose={() => setOpen(false)} />}
      <ConfirmDialog
        isOpen={!!toDisconnect}
        onClose={() => setToDisconnect(null)}
        isLoading={remove.busy}
        isDestructive
        title="Disconnect this account?"
        confirmLabel="Disconnect"
        message={
          <>
            The stored token is deleted, together with the {toDisconnect?._count?.zones ?? 0} domains, {toDisconnect?._count?.records ?? 0} records and {toDisconnect ? jobsOf(toDisconnect).length : 0} jobs that belong to{' '}
            <strong className="font-medium text-fg">{toDisconnect?.name}</strong>, including their history. Your DNS at Cloudflare does not change.
            <br />
            <br />
            To use a new token, choose “Replace token” instead. That keeps everything.
          </>
        }
        onConfirm={() =>
          toDisconnect &&
          remove.submit(async () => {
            try {
              await api(`/api/providers/${toDisconnect.id}`, 'DELETE');
              toast.success(`${toDisconnect.name} was disconnected.`);
              setToDisconnect(null);
            } catch (err: any) {
              toast.error(err.message);
            }
            await invalidate('providers', 'zones', 'records', 'jobs');
          })
        }
      />
    </>
  );
}
