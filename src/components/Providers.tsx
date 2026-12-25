'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePersisted } from '@/lib/use-persisted';
import { maskText } from '@/lib/privacy';
import { useStats } from '@/lib/queries';
import { ToastProvider } from './ui/toast';

export type Theme = 'dark' | 'light' | 'system';

interface Prefs {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Privacy mode: addresses (and optionally host names) are masked on screen. */
  isPrivate: boolean;
  setPrivate: (on: boolean) => void;
  hideDomains: boolean;
  setHideDomains: (on: boolean) => void;
  /** Apply the current privacy settings to any text that may contain addresses. */
  mask: (text: string) => string;
  /** The dashboard timezone from Settings; every absolute time uses it. */
  timezone: string;
}

const PrefsContext = createContext<Prefs | null>(null);

export function usePrefs(): Prefs {
  const prefs = useContext(PrefsContext);
  if (!prefs) throw new Error('usePrefs must be used within Providers');
  return prefs;
}

function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = usePersisted<Theme>('pulsedns_theme', 'dark');
  const [privacy, setPrivacy] = usePersisted<'on' | 'off'>('pulsedns_privacy', 'off');
  const [domains, setDomains] = usePersisted<'on' | 'off'>('pulsedns_privacy_domains', 'off');
  const timezone = useStats().data?.timezone ?? 'UTC';

  // The inline script in layout.tsx does the same before the first paint
  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () =>
      document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && system.matches));
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [theme]);

  const value = useMemo<Prefs>(() => {
    const isPrivate = privacy === 'on';
    const hideDomains = domains === 'on';
    return {
      theme,
      setTheme,
      isPrivate,
      setPrivate: (on) => setPrivacy(on ? 'on' : 'off'),
      hideDomains,
      setHideDomains: (on) => setDomains(on ? 'on' : 'off'),
      mask: (text) => (isPrivate ? maskText(text, hideDomains) : text),
      timezone,
    };
  }, [theme, setTheme, privacy, setPrivacy, domains, setDomains, timezone]);

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // 'always': a lost connection must surface as an error, not as a request that silently waits
          queries: { retry: 1, staleTime: 5_000, networkMode: 'always' },
        },
      })
  );
  return (
    <QueryClientProvider client={client}>
      <PrefsProvider>
        <ToastProvider>{children}</ToastProvider>
      </PrefsProvider>
    </QueryClientProvider>
  );
}
