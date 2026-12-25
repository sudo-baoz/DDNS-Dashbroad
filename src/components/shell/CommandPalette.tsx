'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CornerDownLeft, Eye, EyeOff, Globe, ListTree, Moon, Plus, Radio, Search, Sun, Timer, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { useAgents, useJobs, useRecords, useZones } from '@/lib/queries';
import { usePrefs } from '../Providers';
import { ALL_PAGES } from './nav';

interface Command {
  id: string;
  group: string;
  label: string;
  detail?: string;
  icon: LucideIcon;
  run: () => void;
}

const PER_GROUP = 5;

export function CommandPalette({ isOpen, onOpen, onClose }: { isOpen: boolean; onOpen: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const router = useRouter();
  const prefs = usePrefs();
  // Loaded when first opened, then served from the shared cache
  const zones = useZones(isOpen);
  const records = useRecords(isOpen);
  const jobs = useJobs(isOpen);
  const agents = useAgents(isOpen);
  const isLoading = isOpen && [zones, records, jobs, agents].some((q) => q.isLoading);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (isOpen) {
        e.preventDefault();
        return onClose();
      }
      // Never while typing or over another dialog: Ctrl+K edits text on macOS, and input would be lost
      const target = e.target as HTMLElement;
      if (target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      onOpen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onOpen, onClose]);

  useEffect(() => {
    if (isOpen && !dialog.current?.open) {
      setText('');
      setActive(0);
      dialog.current?.showModal();
    } else if (!isOpen && dialog.current?.open) dialog.current.close();
  }, [isOpen]);

  const commands = useMemo<Command[]>(() => {
    const go = (href: string) => () => router.push(href);
    const id = encodeURIComponent;
    return [
      ...ALL_PAGES.map((p) => ({ id: p.href, group: 'Go to', label: p.label, icon: p.icon, run: go(p.href) })),
      { id: 'new-record', group: 'Actions', label: 'Create DNS record', icon: Plus, run: go('/records?new=1') },
      { id: 'new-job', group: 'Actions', label: 'Create DDNS job', icon: Plus, run: go('/jobs?new=1') },
      { id: 'new-agent', group: 'Actions', label: 'Add remote agent', icon: Plus, run: go('/agents?new=1') },
      {
        id: 'privacy',
        group: 'Actions',
        label: prefs.isPrivate ? 'Turn off privacy mode' : 'Turn on privacy mode',
        icon: prefs.isPrivate ? Eye : EyeOff,
        run: () => prefs.setPrivate(!prefs.isPrivate),
      },
      { id: 'dark', group: 'Actions', label: 'Use dark theme', icon: Moon, run: () => prefs.setTheme('dark') },
      { id: 'light', group: 'Actions', label: 'Use light theme', icon: Sun, run: () => prefs.setTheme('light') },
      ...(zones.data ?? []).map((z) => ({ id: z.id, group: 'Domains', label: z.name, icon: Globe, run: go(`/domains?domain=${id(z.id)}`) })),
      ...(records.data ?? []).map((r) => ({
        id: r.id,
        group: 'DNS records',
        label: r.name,
        detail: `${r.type} ${r.content}`,
        icon: ListTree,
        run: go(`/records?record=${id(r.id)}`),
      })),
      ...(jobs.data ?? []).map((j) => ({ id: j.id, group: 'DDNS jobs', label: j.name, detail: j.record.name, icon: Timer, run: go(`/jobs?job=${j.id}`) })),
      ...(agents.data ?? []).map((a) => ({
        id: a.id,
        group: 'Remote agents',
        label: a.name,
        detail: a.lastReportedIPv4 ?? a.lastReportedIPv6 ?? undefined,
        icon: Radio,
        run: go(`/agents?agent=${a.id}`),
      })),
    ];
  }, [router, prefs, zones.data, records.data, jobs.data, agents.data]);

  const needle = text.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle) return commands.filter((c) => c.group === 'Go to' || c.group === 'Actions');
    const seen: Record<string, number> = {};
    return commands.filter((c) => {
      if (!`${c.label} ${c.detail ?? ''} ${c.group}`.toLowerCase().includes(needle)) return false;
      seen[c.group] = (seen[c.group] ?? 0) + 1;
      return seen[c.group] <= PER_GROUP;
    });
  }, [commands, needle]);

  useEffect(() => setActive(0), [needle]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (command?: Command) => {
    if (!command) return;
    onClose();
    command.run();
  };

  return (
    <dialog
      ref={dialog}
      data-kind="modal"
      aria-label="Command palette"
      onClose={onClose}
      onMouseDown={(e) => e.target === dialog.current && onClose()}
      className="overlay mx-auto mt-[min(12dvh,120px)] w-[calc(100%-1.5rem)] max-w-xl flex-col overflow-hidden rounded-xl border border-line-strong !bg-raised shadow-overlay open:flex"
      style={{ maxHeight: 'min(70dvh, 520px)' }}
    >
      <div className="flex items-center gap-3 border-b px-4">
        <Search className="h-[18px] w-[18px] shrink-0 text-fg-3" aria-hidden />
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls="command-results"
          aria-activedescendant={results[active] ? `command-${active}` : undefined}
          aria-label="Search domains, records, jobs, agents and commands"
          placeholder="Search or jump to…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setActive((active + step + results.length) % Math.max(1, results.length));
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              run(results[active]);
            }
          }}
          className="h-14 min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-fg-3"
        />
        <kbd className="hidden rounded-sm border border-line-strong px-1.5 text-xs text-fg-3 sm:block">Esc</kbd>
      </div>
      <div ref={list} id="command-results" role="listbox" aria-label="Results" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-2">
        {results.map((c, i) => (
          <React.Fragment key={`${c.group}:${c.id}`}>
            {c.group !== results[i - 1]?.group && (
              <div role="presentation" className="px-2.5 pb-1 pt-2.5 text-xs font-medium text-fg-3">
                {c.group}
              </div>
            )}
            <div
              id={`command-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => i !== active && setActive(i)}
              onClick={() => run(c)}
              className={clsx('flex min-h-[44px] cursor-pointer items-center gap-3 rounded px-2.5 sm:min-h-[36px]', i === active && 'bg-hover')}
            >
              <c.icon className="h-4 w-4 shrink-0 text-fg-3" aria-hidden />
              <span className="min-w-0 truncate">{prefs.mask(c.label)}</span>
              {c.detail && <span className="ml-auto min-w-0 truncate font-mono text-xs text-fg-3">{prefs.mask(c.detail)}</span>}
              {i === active && <CornerDownLeft className={clsx('h-3.5 w-3.5 shrink-0 text-fg-3', !c.detail && 'ml-auto')} aria-hidden />}
            </div>
          </React.Fragment>
        ))}
        {results.length === 0 && (
          <p className="px-4 py-10 text-center text-fg-2">{isLoading ? 'Loading your domains and jobs…' : `Nothing matches “${text.trim()}”.`}</p>
        )}
      </div>
    </dialog>
  );
}
