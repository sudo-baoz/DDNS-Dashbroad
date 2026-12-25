'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Activity, Cloud, Globe, List, Radio, Server, Waypoints, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import type { JobSummary, Stats } from '@/lib/queries';
import { formatInterval } from '@/lib/format';
import { usePrefs } from '../Providers';
import { IconButton, buttonClass } from '../ui/button';
import { SideDrawer } from '../ui/overlay';
import { Badge, Details, JobStatusLabel, Panel, Private, SectionTitle, StatusIcon, StatusIndicator, Time, jobLabel, jobTone, useNow, type Tone } from '../ui/display';
import { workerState } from '../shell/Sidebar';

const MAX_SOURCES = 5;
const MAX_RECORDS = 6;
const ROW = 60;
/** An edge moves only when a run went over it this recently. */
const ACTIVE_MS = 60_000;

interface Node {
  id: string;
  column: 0 | 1 | 2 | 3;
  title: string;
  subtitle: string;
  mono?: boolean;
  icon: LucideIcon;
  tone: Tone;
  state: string;
  jobs: JobSummary[];
  href: string;
  linkLabel: string;
}

const COLUMNS = [
  { title: 'Address source', left: 0, width: 22 },
  { title: 'Scheduler', left: 28, width: 17 },
  { title: 'DNS provider', left: 51, width: 17 },
  { title: 'Records', left: 74, width: 26 },
];
const RANK: Tone[] = ['bad', 'waiting', 'warn', 'neutral', 'ok', 'paused'];
const byProblem = (a: JobSummary, b: JobSummary) => RANK.indexOf(jobTone(a)) - RANK.indexOf(jobTone(b)) || a.record.name.localeCompare(b.record.name);

function buildNodes(stats: Stats) {
  const worker = workerState(stats);
  const jobs = [...stats.jobs].sort(byProblem);
  const server = jobs.filter((j) => j.sourceMode === 'SERVER_IP');
  const sources: Node[] = [];
  if (server.length) {
    const ips = [stats.serverIpChanges.IPv4?.newIp, stats.serverIpChanges.IPv6?.newIp].filter(Boolean);
    sources.push({
      id: 'server', column: 0, title: 'This server', subtitle: ips[0] ?? 'Public address', mono: !!ips[0], icon: Server,
      tone: server.some((j) => j.enabled && j.status === 'SUCCESS') ? 'ok' : 'neutral',
      state: 'Detects its own public address', jobs: server, href: '/settings?tab=detection', linkLabel: 'IP detection settings',
    });
  }
  for (const a of stats.agents) {
    const mine = jobs.filter((j) => j.remoteAgentId === a.id);
    if (!mine.length) continue;
    sources.push({
      id: a.id, column: 0, title: a.name, subtitle: a.lastReportedIPv4 ?? a.lastReportedIPv6 ?? 'Nothing reported', mono: !!(a.lastReportedIPv4 ?? a.lastReportedIPv6), icon: Radio,
      tone: a.status === 'ONLINE' ? 'ok' : a.status === 'OFFLINE' ? 'bad' : 'neutral',
      state: a.status === 'ONLINE' ? 'Online' : a.status === 'OFFLINE' ? 'Offline' : 'Never reported',
      jobs: mine, href: `/agents?agent=${a.id}`, linkLabel: 'Open agent',
    });
  }
  const providers: Node[] = stats.connectedProviders
    .filter((p) => jobs.some((j) => j.record.providerId === p.id))
    .map((p) => {
      const isUp = p.status === 'CONNECTED' && !p.isDown;
      return {
        id: p.id, column: 2 as const, title: p.name, subtitle: isUp ? 'Connected' : 'Disconnected', icon: Cloud, tone: isUp ? 'ok' as const : 'bad' as const,
        state: isUp ? 'Connected' : p.statusMessage || 'Disconnected', jobs: jobs.filter((j) => j.record.providerId === p.id), href: '/integrations', linkLabel: 'Open integration',
      };
    });
  const records: Node[] = [];
  for (const j of jobs) {
    const known = records.find((r) => r.id === j.record.id);
    if (known) {
      known.jobs.push(j);
      continue;
    }
    records.push({
      id: j.record.id, column: 3, title: j.record.name, subtitle: j.record.content, mono: true, icon: Globe, tone: jobTone(j), state: jobLabel(j),
      jobs: [j], href: `/records?record=${encodeURIComponent(j.record.id)}`, linkLabel: 'Open record',
    });
  }
  const engine: Node = {
    id: 'engine', column: 1, title: 'PulseDNS', subtitle: worker.label, icon: Activity, tone: worker.tone, state: `Scheduler ${worker.label.toLowerCase()}`,
    jobs, href: '/settings?tab=system', linkLabel: 'System health',
  };
  return { sources: sources.slice(0, MAX_SOURCES), engine, providers, records: records.slice(0, MAX_RECORDS), hidden: Math.max(0, sources.length - MAX_SOURCES) + Math.max(0, records.length - MAX_RECORDS) };
}

const EDGE: Partial<Record<Tone, string>> = { ok: 'rgb(var(--ok))', bad: 'rgb(var(--bad))', warn: 'rgb(var(--warn))', waiting: 'rgb(var(--warn))' };

export function Topology({ stats }: { stats: Stats }) {
  const { mask } = usePrefs();
  const now = useNow();
  const [openId, setOpenId] = useState<string | null>(null);
  const [asList, setAsList] = useState(false);
  const { sources, engine, providers, records, hidden } = useMemo(() => buildNodes(stats), [stats]);
  const columns = [sources, [engine], providers, records];
  const nodes = columns.flat();
  const open = nodes.find((n) => n.id === openId);
  const height = Math.max(3, ...columns.map((c) => c.length)) * ROW;
  const y = (n: Node) => ((columns[n.column].indexOf(n) + 0.5) * height) / columns[n.column].length;
  const isMoving = (jobs: JobSummary[]) => jobs.some((j) => j.enabled && j.lastExecutionAt && now - new Date(j.lastExecutionAt).getTime() < ACTIVE_MS);

  const edges = [
    ...sources.map((s) => ({ from: s, to: engine, tone: s.tone, jobs: s.jobs })),
    ...providers.map((p) => ({ from: engine, to: p, tone: engine.tone === 'bad' ? engine.tone : p.tone, jobs: p.jobs })),
    ...records.flatMap((r) => {
      const p = providers.find((x) => x.id === r.jobs[0].record.providerId);
      return p ? [{ from: p, to: r, tone: r.tone, jobs: r.jobs }] : [];
    }),
  ];

  return (
    <Panel
      title="Update path"
      description="How each address reaches DNS"
      actions={
        <span className="hidden md:block">
          <IconButton icon={asList ? Waypoints : List} label={asList ? 'Show as diagram' : 'Show as list'} onClick={() => setAsList(!asList)} />
        </span>
      }
    >
      {!asList && (
        <div className="relative hidden md:block" role="group" aria-label="Update path diagram">
          <div aria-hidden className="relative mb-2 h-5 text-xs text-fg-3">
            {COLUMNS.map((c) => (
              <span key={c.title} className="absolute truncate" style={{ left: `${c.left}%`, width: `${c.width}%` }}>
                {c.title}
              </span>
            ))}
          </div>
          <div className="relative" style={{ height }}>
            <svg aria-hidden className="absolute inset-0 h-full w-full" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
              {edges.map(({ from, to, tone, jobs }) => {
                const x1 = COLUMNS[from.column].left + COLUMNS[from.column].width;
                const x2 = COLUMNS[to.column].left;
                const mid = (x1 + x2) / 2;
                const d = `M${x1} ${y(from)}C${mid} ${y(from)} ${mid} ${y(to)} ${x2} ${y(to)}`;
                const isLit = !openId || jobs.some((j) => open?.jobs.includes(j));
                const line = { d, fill: 'none', vectorEffect: 'non-scaling-stroke' as const, stroke: EDGE[tone] ?? 'rgb(var(--control))' };
                return (
                  <g key={`${from.id}-${to.id}`} opacity={isLit ? 1 : 0.25}>
                    <path {...line} strokeWidth="1.5" strokeOpacity="0.55" strokeDasharray={tone === 'bad' || tone === 'waiting' ? '5 5' : undefined} />
                    {isMoving(jobs) && tone === 'ok' && <path {...line} strokeWidth="2.5" className="animate-flow" />}
                  </g>
                );
              })}
            </svg>
            {nodes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => setOpenId(n.id)}
                aria-haspopup="dialog"
                title={mask(`${n.title}\n${n.subtitle}`)}
                className="absolute flex h-[50px] -translate-y-1/2 items-center gap-2 rounded border border-line-strong bg-raised px-2.5 text-left transition-colors hover:border-control hover:bg-hover"
                style={{ left: `${COLUMNS[n.column].left}%`, width: `${COLUMNS[n.column].width}%`, top: y(n) }}
              >
                <StatusIcon tone={n.tone} className="!h-4 !w-4" />
                <span className="min-w-0">
                  <span className={clsx('block truncate text-sm font-medium', n.column === 3 && 'font-mono text-xs')}>{mask(n.title)}</span>
                  <span className={clsx('block truncate text-xs text-fg-3', n.mono && 'font-mono')}>{mask(n.subtitle)}</span>
                </span>
                <span className="sr-only">{mask(n.state)}. Show details</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <ul className={clsx('divide-y', !asList && 'md:hidden')} aria-label="Update paths">
        {records.map((r) => {
          const j = r.jobs[0];
          const source = sources.find((s) => s.jobs.includes(j));
          return (
            <li key={r.id}>
              <button type="button" onClick={() => setOpenId(r.id)} className="grid w-full grid-cols-[18px_1fr] gap-x-3 py-3 text-left first:pt-0">
                <StatusIcon tone={r.tone} className="mt-0.5" />
                <span className="min-w-0">
                  <span className="block truncate font-mono text-sm font-medium">{mask(r.title)}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-fg-2">
                    <span className="sr-only">Path: </span>
                    {source ? mask(source.title) : 'More sources'}
                    <span aria-hidden className="text-fg-3">→</span>
                    PulseDNS
                    <span aria-hidden className="text-fg-3">→</span>
                    {providers.find((p) => p.id === j.record.providerId)?.title}
                  </span>
                  <span className="text-sm text-fg-3">{r.state}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <Link href="/jobs" className={clsx(buttonClass('ghost', 'sm'), 'mt-3')}>
          {hidden} more in DDNS jobs
        </Link>
      )}

      <SideDrawer isOpen={!!open} onClose={() => setOpenId(null)} title={open ? mask(open.title) : ''} description={open && COLUMNS[open.column].title.replace(/s$/, '')} footer={open && <Link href={open.href} className={buttonClass('primary')}>{open.linkLabel}</Link>}>
        {open && (
          <>
            <Details
              items={[
                ['Status', <StatusIndicator key="s" tone={open.tone}>{mask(open.state)}</StatusIndicator>],
                [open.mono ? 'Address' : 'Detail', <span key="a" className={clsx(open.mono && 'font-mono')}>{mask(open.subtitle)}</span>],
                ['Jobs', String(open.jobs.length)],
              ]}
            />
            <SectionTitle>Jobs on this path</SectionTitle>
            <ul className="divide-y rounded border">
              {open.jobs.map((j) => (
                <li key={j.id} className="p-3">
                  <div className="flex items-center justify-between gap-3">
                    <Link href={`/jobs?job=${j.id}`} className="min-w-0 truncate font-medium hover:underline">
                      {j.name}
                    </Link>
                    <JobStatusLabel job={j} />
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-fg-3">
                    <Private>{j.record.name}</Private>
                    <Badge>{j.ipVersion}</Badge>
                    every {formatInterval(j.intervalSeconds)}, last run <Time value={j.lastExecutionAt} fallback="never" />
                  </p>
                  {j.lastError && <p className="mt-1 break-words text-sm text-bad-text">{mask(j.lastError)}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </SideDrawer>
    </Panel>
  );
}
