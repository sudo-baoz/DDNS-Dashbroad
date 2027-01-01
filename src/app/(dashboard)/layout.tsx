'use client';

import React, { Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { useStats } from '@/lib/queries';
import { BottomNav } from '@/components/shell/BottomNav';
import { CommandPalette } from '@/components/shell/CommandPalette';
import { ConnectionBanner, Header } from '@/components/shell/Header';
import { Sidebar } from '@/components/shell/Sidebar';
import { pageLabel } from '@/components/shell/nav';

const never = () => () => {};

/**
 * The page hydrates after the shell, which has started loading shared data by then. Data that won
 * that race would no longer match the prerendered skeleton, so a page renders in the browser only.
 */
function AfterHydration({ children }: { children: React.ReactNode }) {
  return useSyncExternalStore(never, () => true, () => false) ? children : null;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [isSearching, setSearching] = useState(false);
  const pathname = usePathname();
  const name = useStats().data?.dashboardName ?? 'PulseDNS';
  const openSearch = useCallback(() => setSearching(true), []);
  const closeSearch = useCallback(() => setSearching(false), []);

  useEffect(() => {
    document.title = `${pageLabel(pathname)} — ${name}`;
  }, [pathname, name]);

  return (
    <>
      {/* The shell of every page needs this; ask for it together with the code, not after it */}
      <link rel="preload" href="/api/dashboard/stats" as="fetch" crossOrigin="anonymous" />
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault(); // a hash in the history would make the router miss the next Back
          document.getElementById('main')?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-toast focus:rounded focus:bg-primary focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-h-dvh flex-col transition-[padding] duration-[240ms] ease-[var(--ease)] lg:pl-[var(--sidebar-width)]">
        <Header onSearch={openSearch} />
        <ConnectionBanner />
        <main id="main" tabIndex={-1} className="flex-1 px-4 pb-[calc(var(--bottom-nav-height)+2rem)] pt-6 outline-none sm:px-6 lg:px-8 lg:pt-7">
          <div key={pathname} className="animate-page mx-auto w-full max-w-[1520px] space-y-6">
            {/* Pages read filters from the URL, which only exists in the browser */}
            <Suspense>
              <AfterHydration>{children}</AfterHydration>
            </Suspense>
          </div>
        </main>
      </div>
      <BottomNav />
      <CommandPalette isOpen={isSearching} onOpen={openSearch} onClose={closeSearch} />
    </>
  );
}
