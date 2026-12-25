'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Monitor, Moon, RefreshCw, Search, Sun, WifiOff } from 'lucide-react';
import { useStats } from '@/lib/queries';
import { usePrefs, type Theme } from '../Providers';
import { IconButton, Button } from '../ui/button';
import { DropdownMenu } from '../ui/overlay';
import { Breadcrumb, Time } from '../ui/display';
import { NotificationCenter } from './NotificationCenter';
import { Logo } from './Sidebar';
import { pageLabel } from './nav';

const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'Match system', icon: Monitor },
];

function useOnline() {
  const [isOnline, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return isOnline;
}

/** Shown when live data stopped arriving; what is on screen stays, labelled with its age. */
export function ConnectionBanner() {
  const stats = useStats();
  const isOnline = useOnline();
  if ((isOnline && !stats.isError) || !stats.data) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b border-warn/30 bg-warn/10 px-4 py-2 text-sm">
      <span className="flex items-center gap-2 font-medium text-warn-text">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
        {isOnline ? 'PulseDNS is not answering.' : 'You are offline.'}
      </span>
      <span>
        Showing data from <Time value={new Date(stats.dataUpdatedAt)} />.
      </span>
      <Button size="sm" onClick={() => stats.refetch()} loading={stats.isFetching}>
        Reconnect
      </Button>
    </div>
  );
}

export function Header({ onSearch }: { onSearch: () => void }) {
  const pathname = usePathname();
  const stats = useStats();
  const isOnline = useOnline();
  const client = useQueryClient();
  const isFetching = useIsFetching() > 0;
  const { theme, setTheme, isPrivate, setPrivate } = usePrefs();
  const page = pageLabel(pathname);
  const isStale = !isOnline || stats.isError;
  const ThemeIcon = THEMES.find((t) => t.value === theme)?.icon ?? Moon;

  return (
    <header className="sticky top-0 z-header flex h-[var(--header-height)] items-center gap-1 border-b bg-canvas/95 pl-4 pr-2 backdrop-blur-sm sm:gap-2 sm:px-6 lg:px-8">
      <Link href="/" aria-label="PulseDNS overview" className="mr-2 lg:hidden">
        <Logo className="h-7 w-7" />
      </Link>
      <div className="min-w-0 lg:hidden">
        <span className="block truncate font-semibold">{page}</span>
      </div>
      <div className="hidden min-w-0 lg:block">
        <Breadcrumb items={pathname === '/' ? [{ label: page }] : [{ label: stats.data?.dashboardName ?? 'PulseDNS', href: '/' }, { label: page }]} />
      </div>

      <div className="ml-auto flex items-center gap-0 sm:gap-1">
        <button
          onClick={onSearch}
          className="mr-2 hidden h-9 w-60 items-center gap-2.5 rounded border border-line-strong bg-surface px-3 text-sm text-fg-3 transition-colors hover:border-control md:flex xl:w-72"
        >
          <Search className="h-4 w-4" aria-hidden />
          Search
          <kbd className="ml-auto rounded-sm border border-line-strong px-1.5 font-sans text-xs">Ctrl K</kbd>
        </button>
        <IconButton icon={Search} label="Search" onClick={onSearch} className="md:hidden" />

        <span className="mr-1 hidden items-center gap-2 text-sm text-fg-3 xl:flex">
          <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${isStale ? 'bg-warn' : stats.data ? 'bg-ok' : 'bg-fg-3'}`} />
          {isStale ? 'Not live' : 'Live'}
          {stats.data && (
            <>
              , updated <Time value={new Date(stats.dataUpdatedAt)} />
            </>
          )}
        </span>
        <IconButton icon={RefreshCw} label="Refresh data" loading={isFetching} onClick={() => client.invalidateQueries()} className="hidden sm:inline-flex" />
        <IconButton
          icon={isPrivate ? EyeOff : Eye}
          label={isPrivate ? 'Turn off privacy mode' : 'Turn on privacy mode'}
          aria-pressed={isPrivate}
          onClick={() => setPrivate(!isPrivate)}
          className={isPrivate ? '!text-primary-text' : undefined}
        />
        <DropdownMenu
          label="Theme"
          trigger={(props) => <IconButton icon={ThemeIcon} label="Theme" {...props} />}
          items={THEMES.map((t) => ({ label: t.label, checked: theme === t.value, onSelect: () => setTheme(t.value) }))}
        />
        <NotificationCenter />
      </div>
    </header>
  );
}
