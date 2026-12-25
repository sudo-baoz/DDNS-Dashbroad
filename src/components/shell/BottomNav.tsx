'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Ellipsis } from 'lucide-react';
import clsx from 'clsx';
import { useStats } from '@/lib/queries';
import { ALL_PAGES, NAV, isActive } from './nav';
import { navBadges, workerState } from './Sidebar';
import { BottomSheet } from '../ui/overlay';
import { StatusIndicator } from '../ui/display';

const SHORT: Record<string, string> = { '/': 'Overview', '/records': 'Records', '/jobs': 'Jobs', '/activity': 'Activity' };
const TABS = ALL_PAGES.filter((i) => SHORT[i.href]);

export function BottomNav() {
  const pathname = usePathname();
  const [isOpen, setOpen] = useState(false);
  const { data: stats } = useStats();
  const badges = navBadges(stats);
  const worker = workerState(stats);
  const isElsewhere = !TABS.some((t) => isActive(t.href, pathname));
  const hiddenIssues = ALL_PAGES.some((i) => !SHORT[i.href] && badges[i.href]?.count);
  const tab = 'relative flex h-[60px] flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors';
  const dot = <span aria-hidden className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-bad ring-2 ring-sidebar" />;

  return (
    <>
      {/* Hidden while a form dialog is open: <dialog> covers it, so it cannot clash with the keyboard */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-nav flex border-t bg-sidebar pb-[env(safe-area-inset-bottom)] lg:hidden">
        {TABS.map(({ href, icon: Icon }) => {
          const current = isActive(href, pathname);
          return (
            <Link key={href} href={href} aria-current={current ? 'page' : undefined} className={clsx(tab, current ? 'text-fg' : 'text-fg-3')}>
              {current && <span aria-hidden className="absolute inset-x-5 top-0 h-[2px] rounded-full bg-primary-text" />}
              <span className="relative">
                <Icon className={clsx('h-5 w-5', current && 'text-primary-text')} strokeWidth={1.75} aria-hidden />
                {!!badges[href]?.count && dot}
              </span>
              {SHORT[href]}
              {!!badges[href]?.count && <span className="sr-only">, {badges[href].count} {badges[href].label}</span>}
            </Link>
          );
        })}
        <button onClick={() => setOpen(true)} aria-haspopup="dialog" className={clsx(tab, isElsewhere ? 'text-fg' : 'text-fg-3')}>
          {isElsewhere && <span aria-hidden className="absolute inset-x-5 top-0 h-[2px] rounded-full bg-primary-text" />}
          <span className="relative">
            <Ellipsis className={clsx('h-5 w-5', isElsewhere && 'text-primary-text')} strokeWidth={1.75} aria-hidden />
            {hiddenIssues && dot}
          </span>
          More
        </button>
      </nav>

      <BottomSheet isOpen={isOpen} onClose={() => setOpen(false)} title="More">
        {NAV.map((group) => {
          const items = group.items.filter((i) => !SHORT[i.href]);
          return (
            <div key={group.group} className="mb-4">
              <h3 className="mb-1 text-sm text-fg-3">{group.group}</h3>
              <ul className="grid grid-cols-2 gap-2">
                {items.map(({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={() => setOpen(false)}
                      aria-current={isActive(href, pathname) ? 'page' : undefined}
                      className="flex h-12 items-center gap-2 rounded border px-2.5 font-medium text-fg-2 aria-[current=page]:border-primary aria-[current=page]:text-fg"
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                      <span className="truncate">{label}</span>
                      {!!badges[href]?.count && <span className="ml-auto text-xs text-bad-text">{badges[href].count}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <div className="flex items-center justify-between border-t pt-4 text-sm text-fg-3">
          <StatusIndicator tone={worker.tone}>Scheduler {worker.label.toLowerCase()}</StatusIndicator>
          {stats && <span>v{stats.version}</span>}
        </div>
      </BottomSheet>
    </>
  );
}
