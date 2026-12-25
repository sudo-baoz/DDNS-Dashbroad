'use client';

import React, { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, Info, Loader2, PauseCircle, RefreshCw, XCircle, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { usePrefs } from '../Providers';
import { Button } from './button';
import { countdown, timeAgo } from '@/lib/format';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral' | 'paused' | 'busy' | 'waiting';

const TONES: Record<Tone, { icon: LucideIcon; text: string; badge: string }> = {
  ok: { icon: CheckCircle2, text: 'text-ok-text', badge: 'bg-ok/10 text-ok-text' },
  warn: { icon: AlertTriangle, text: 'text-warn-text', badge: 'bg-warn/10 text-warn-text' },
  bad: { icon: XCircle, text: 'text-bad-text', badge: 'bg-bad/10 text-bad-text' },
  info: { icon: Info, text: 'text-primary-text', badge: 'bg-primary/10 text-primary-text' },
  neutral: { icon: CircleDashed, text: 'text-fg-3', badge: 'bg-hover text-fg-2' },
  paused: { icon: PauseCircle, text: 'text-fg-3', badge: 'bg-hover text-fg-2' },
  busy: { icon: Loader2, text: 'text-primary-text', badge: 'bg-primary/10 text-primary-text' },
  waiting: { icon: Clock, text: 'text-warn-text', badge: 'bg-warn/10 text-warn-text' },
};

/** State as icon and words, so it never depends on color alone. */
export function StatusIndicator({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  const { icon: Icon, text } = TONES[tone];
  return (
    <span className={clsx('inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium', text, className)}>
      <Icon className={clsx('h-4 w-4 shrink-0', tone === 'busy' && 'animate-spin')} aria-hidden />
      {children}
    </span>
  );
}

export function StatusIcon({ tone, className }: { tone: Tone; className?: string }) {
  const { icon: Icon, text } = TONES[tone];
  return <Icon className={clsx('h-[18px] w-[18px] shrink-0', text, className)} aria-hidden />;
}

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center whitespace-nowrap rounded-sm px-1.5 py-px text-xs font-medium', TONES[tone].badge, className)}>
      {children}
    </span>
  );
}

export const severityTone = (severity: string): Tone =>
  ({ ERROR: 'bad', WARN: 'warn', SUCCESS: 'ok' } as Record<string, Tone>)[severity] ?? 'info';
export const severityLabel = (severity: string) =>
  ({ ERROR: 'Error', WARN: 'Warning', SUCCESS: 'Success' } as Record<string, string>)[severity] ?? 'Info';

export function jobTone(job: { enabled: boolean; status: string }): Tone {
  if (!job.enabled) return 'paused';
  return ({ SUCCESS: 'ok', FAILED: 'bad', WAITING_FOR_IP: 'waiting' } as Record<string, Tone>)[job.status] ?? 'neutral';
}
export function jobLabel(job: { enabled: boolean; status: string }): string {
  if (!job.enabled) return 'Paused';
  return ({ SUCCESS: 'In sync', FAILED: 'Failing', WAITING_FOR_IP: 'Waiting for IP' } as Record<string, string>)[job.status] ?? 'Not run yet';
}
export const JobStatusLabel = ({ job }: { job: { enabled: boolean; status: string } }) => (
  <StatusIndicator tone={jobTone(job)}>{jobLabel(job)}</StatusIndicator>
);
export const AgentStatusLabel = ({ status }: { status: string }) => (
  <StatusIndicator tone={status === 'ONLINE' ? 'ok' : status === 'OFFLINE' ? 'bad' : 'neutral'}>
    {status === 'ONLINE' ? 'Online' : status === 'OFFLINE' ? 'Offline' : 'Never reported'}
  </StatusIndicator>
);
export const RUN = {
  SUCCESS: { tone: 'info', label: 'Updated' },
  NO_CHANGE: { tone: 'ok', label: 'No change' },
  FAILED: { tone: 'bad', label: 'Failed' },
} as const;

/** A titled section of a page. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  flush,
  id,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** No padding around the body, for tables and lists. */
  flush?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={clsx('min-w-0 rounded-lg border bg-surface', className)}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">{title}</h2>
            {description && <p className="text-sm text-fg-3">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={flush ? clsx(title && 'mt-3 border-t') : 'px-4 py-4 sm:px-5'}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <div className="mt-1 max-w-[70ch] text-fg-2">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={clsx('animate-shimmer rounded bg-hover', className)} />;
}

/** Placeholder rows while a list loads. Announced once, drawn as many times as needed. */
export function SkeletonRows({ rows = 5, className = 'h-14' }: { rows?: number; className?: string }) {
  return (
    <div role="status" className="divide-y">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={clsx('flex items-center gap-4 px-4 sm:px-5', className)}>
          <Skeleton className="h-4 w-1/4" />
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="ml-auto h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <Icon className="h-6 w-6 text-fg-3" strokeWidth={1.5} aria-hidden />
      <p className="mt-3 text-lg font-medium">{title}</p>
      {children && <div className="mt-1 max-w-[52ch] text-fg-2">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, what }: { error: unknown; onRetry: () => void; what: string }) {
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-10 text-center">
      <XCircle className="h-6 w-6 text-bad-text" strokeWidth={1.5} aria-hidden />
      <p className="mt-3 text-lg font-medium">Could not load {what}</p>
      <p className="mt-1 max-w-[52ch] break-words text-fg-2">{error instanceof Error ? error.message : 'Unexpected error.'}</p>
      <Button className="mt-5" icon={RefreshCw} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Pick the right state for a query: loading, failed with nothing to show, or the content. */
export function QueryView<T>({
  query,
  what,
  loading,
  children,
}: {
  query: { data: T | undefined; error: unknown; refetch: () => unknown };
  what: string;
  loading?: React.ReactNode;
  children: (data: T) => React.ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <ErrorState what={what} error={query.error} onRetry={() => query.refetch()} />;
  return <>{loading ?? <SkeletonRows />}</>;
}

export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-2 text-sm">
        {items.map((item, i) => (
          <li key={item.label} className="flex min-w-0 items-center gap-2">
            {i > 0 && <span className="text-fg-3" aria-hidden>/</span>}
            {item.href ? (
              <Link href={item.href} className="truncate text-fg-2 hover:text-fg">
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="truncate font-medium">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// One timer per rate for the whole page. Only the components that show time re-render.
function createClock(ms: number) {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let now = Date.now();
  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      now = Date.now();
      timer ??= setInterval(() => {
        if (document.hidden) return;
        now = Date.now();
        listeners.forEach((l) => l());
      }, ms);
      return () => {
        listeners.delete(fn);
        if (listeners.size) return;
        clearInterval(timer);
        timer = undefined;
      };
    },
    get: () => now,
  };
}
const everySecond = createClock(1000);
const everyTenSeconds = createClock(10_000);
export const useNow = (clock = everyTenSeconds) => useSyncExternalStore(clock.subscribe, clock.get, () => 0);

export function useFormatDate() {
  const { timezone } = usePrefs();
  return (date: string | Date | number, options?: Intl.DateTimeFormatOptions) => {
    const format = options ?? { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' };
    return new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', timeZone: timezone, ...format }).format(new Date(date));
  };
}

/** Relative time with the exact moment on hover; `absolute` swaps the two. */
export function Time({ value, absolute, fallback = 'Never' }: { value: string | Date | null | undefined; absolute?: boolean; fallback?: string }) {
  const now = useNow();
  const format = useFormatDate();
  if (!value) return <span>{fallback}</span>;
  const exact = format(value);
  const ago = now ? timeAgo(value, now) : '';
  return (
    <time dateTime={new Date(value).toISOString()} title={absolute ? ago : exact} className={clsx('whitespace-nowrap', absolute && 'font-mono')}>
      {absolute ? exact : ago}
    </time>
  );
}

export function Countdown({ to }: { to: string | null }) {
  const now = useNow(everySecond);
  if (!to) return <span>—</span>;
  const left = countdown(to, now);
  return <span className="whitespace-nowrap font-mono tabular-nums">{left === 'due' ? 'Due now' : left}</span>;
}

/** An address, host name or log text, masked in privacy mode. */
export function Private({ children, mono = true, className }: { children: string; mono?: boolean; className?: string }) {
  const { mask } = usePrefs();
  return <span className={clsx(mono && 'font-mono', className)}>{mask(children)}</span>;
}

/** Label and value pairs in drawers and cards. */
export function Details({ items, className }: { items: [string, React.ReactNode][]; className?: string }) {
  return (
    <dl className={clsx('grid grid-cols-[minmax(110px,auto)_1fr] gap-x-6 gap-y-2.5', className)}>
      {items.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className="text-fg-3">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-2 mt-7 text-base font-semibold first:mt-0">{children}</h3>;
}

export const textLink = 'font-medium text-primary-text underline-offset-4 hover:underline';
