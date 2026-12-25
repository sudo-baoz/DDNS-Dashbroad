'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import clsx from 'clsx';
import { usePersisted } from '@/lib/use-persisted';
import { useStats, type Stats } from '@/lib/queries';
import { NAV, isActive } from './nav';
import { Tooltip } from '../ui/overlay';
import { StatusIcon, type Tone } from '../ui/display';

export function Logo({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="rgb(var(--primary))" />
      <path d="M6 17h5l3-8 4 14 3-6h5" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Problems worth a number in the navigation. */
export function navBadges(stats?: Stats): Record<string, { count: number; label: string }> {
  const issues = stats?.health.issues ?? [];
  const count = (prefix: string) => issues.filter((i) => i.id.startsWith(prefix)).length;
  return {
    '/jobs': { count: count('job:'), label: 'jobs need attention' },
    '/agents': { count: count('agent:'), label: 'agents offline' },
    '/integrations': { count: count('provider:'), label: 'providers disconnected' },
  };
}

export function workerState(stats?: Stats): { tone: Tone; label: string } {
  if (!stats) return { tone: 'neutral', label: 'Unknown' };
  if (stats.metrics.workerStatus === 'active') return { tone: 'ok', label: 'Running' };
  return stats.metrics.lastHeartbeat ? { tone: 'bad', label: 'Stopped' } : { tone: 'neutral', label: 'Not started' };
}

export function Sidebar() {
  const pathname = usePathname();
  const [sidebar, setSidebar] = usePersisted<'expanded' | 'collapsed'>('pulsedns_sidebar', 'expanded');
  const isCollapsed = sidebar === 'collapsed';
  const { data: stats } = useStats();
  const badges = navBadges(stats);
  const worker = workerState(stats);

  useEffect(() => {
    document.documentElement.dataset.sidebar = sidebar;
  }, [sidebar]);

  const nav = useRef<HTMLElement>(null);
  const [marker, setMarker] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const link = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    setMarker(link ? { top: link.offsetTop, height: link.offsetHeight } : null);
  }, [pathname, isCollapsed]);

  return (
    <aside className="fixed inset-y-0 left-0 z-nav hidden w-[var(--sidebar-width)] flex-col border-r bg-sidebar transition-[width] duration-[240ms] ease-[var(--ease)] lg:flex">
      <Link href="/" className="flex h-[var(--header-height)] shrink-0 items-center gap-2.5 overflow-hidden px-[18px]" aria-label="PulseDNS overview">
        <Logo className="h-8 w-8 shrink-0" />
        {!isCollapsed && <span className="text-lg font-semibold tracking-tight">PulseDNS</span>}
      </Link>

      <nav ref={nav} aria-label="Main" className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-2">
        {marker && (
          <span
            aria-hidden
            className="absolute left-3 right-3 top-0 rounded bg-hover transition-transform duration-200 ease-[var(--ease)] before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-primary-text"
            style={{ transform: `translateY(${marker.top}px)`, height: marker.height }}
          />
        )}
        {NAV.map((group, i) => (
          <div key={group.group} className={clsx(i > 0 && 'mt-5')}>
            {isCollapsed ? i > 0 && <hr className="mx-2 mb-3" /> : <h2 className="px-3 pb-1 text-xs font-medium text-fg-3">{group.group}</h2>}
            <ul className="space-y-0.5">
              {group.items.map(({ href, label, icon: Icon }) => {
                const current = isActive(href, pathname);
                const badge = badges[href];
                return (
                  <li key={href}>
                    <Tooltip text={isCollapsed ? label : null} side="right" className="block">
                      <Link
                        href={href}
                        aria-current={current ? 'page' : undefined}
                        className={clsx(
                          'relative flex h-9 items-center gap-3 rounded px-3 font-medium transition-colors',
                          current ? 'text-fg' : 'text-fg-2 hover:text-fg'
                        )}
                      >
                        <Icon className={clsx('h-[18px] w-[18px] shrink-0', current && 'text-primary-text')} strokeWidth={1.75} aria-hidden />
                        <span className={isCollapsed ? 'sr-only' : 'truncate'}>{label}</span>
                        {!!badge?.count &&
                          (isCollapsed ? (
                            <span aria-hidden className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-bad ring-2 ring-sidebar" />
                          ) : (
                            <span className="ml-auto min-w-[20px] rounded-full bg-bad/15 px-1.5 text-center text-xs text-bad-text">{badge.count}</span>
                          ))}
                        {!!badge?.count && <span className="sr-only">{isCollapsed ? `${badge.count} ${badge.label}` : badge.label}</span>}
                      </Link>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t p-3">
        <Tooltip text={isCollapsed ? `Scheduler: ${worker.label}` : null} side="right" className="block">
          <Link
            href="/settings?tab=system"
            className="flex h-9 items-center gap-3 overflow-hidden rounded px-3 text-sm text-fg-2 hover:bg-hover"
          >
            <StatusIcon tone={worker.tone} />
            <span className={isCollapsed ? 'sr-only' : 'truncate'}>Scheduler {worker.label.toLowerCase()}</span>
            {stats && !isCollapsed && <span className="ml-auto text-xs text-fg-3">v{stats.version}</span>}
            <span className="sr-only">Open system health</span>
          </Link>
        </Tooltip>
        <button
          onClick={() => setSidebar(isCollapsed ? 'expanded' : 'collapsed')}
          aria-expanded={!isCollapsed}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="mt-0.5 flex h-9 w-full items-center gap-3 overflow-hidden rounded px-3 text-sm text-fg-2 hover:bg-hover hover:text-fg"
        >
          {isCollapsed ? <PanelLeftOpen className="h-[18px] w-[18px] shrink-0" aria-hidden /> : <PanelLeftClose className="h-[18px] w-[18px] shrink-0" aria-hidden />}
          {!isCollapsed && 'Collapse'}
        </button>
      </div>
    </aside>
  );
}
