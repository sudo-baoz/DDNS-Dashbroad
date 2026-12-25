'use client';

import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarRange, ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import clsx from 'clsx';
import { Button, IconButton } from './button';
import { Field, Input } from './form';
import { BottomSheet, Popover } from './overlay';
import { useFormatDate } from './display';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Makes the column sortable. */
  sort?: (row: T) => string | number;
  className?: string;
}

/**
 * Table on wide screens, list of cards on phones. Sorting is controlled by the caller, so it can be
 * applied before pagination.
 */
export function DataTable<T extends { id: string }>({
  rows,
  columns,
  card,
  label,
  onOpen,
  sort,
  onSort,
  selected,
  onSelect,
  rowName,
}: {
  rows: T[];
  columns: Column<T>[];
  card: (row: T) => React.ReactNode;
  label: string;
  onOpen?: (row: T) => void;
  sort?: { key: string; desc: boolean };
  onSort?: (key: string) => void;
  selected?: Set<string>;
  onSelect?: (ids: Set<string>) => void;
  /** Names a row's checkbox for screen readers. */
  rowName?: (row: T) => string;
}) {
  const allSelected = rows.length > 0 && rows.every((r) => selected?.has(r.id));
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onSelect?.(next);
  };
  const isControl = (e: React.MouseEvent) => (e.target as Element).closest('a,button,input,label,[popover]');

  return (
    <>
      <div className="hidden overflow-x-auto md:block">
      <table aria-label={label} className="w-full text-left">
        <thead>
          <tr className="border-b text-sm text-fg-3">
            {onSelect && (
              <th className="w-10 py-2.5 pl-5">
                <input
                  type="checkbox"
                  aria-label="Select all rows on this page"
                  checked={allSelected}
                  onChange={(e) => toggle(rows.map((r) => r.id), e.target.checked)}
                  className="block h-4 w-4 accent-[rgb(var(--primary))]"
                />
              </th>
            )}
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}
                className={clsx('whitespace-nowrap px-3 py-2.5 font-medium first:pl-5 last:pr-5', c.className)}
              >
                {c.sort && onSort ? (
                  <button onClick={() => onSort(c.key)} className="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-fg">
                    {c.header}
                    {sort?.key === c.key && (sort.desc ? <ArrowDown className="h-3.5 w-3.5" aria-hidden /> : <ArrowUp className="h-3.5 w-3.5" aria-hidden />)}
                  </button>
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={(e) => !isControl(e) && onOpen?.(row)}
              className={clsx('transition-colors hover:bg-hover/50', onOpen && 'cursor-pointer', selected?.has(row.id) && 'bg-primary/5')}
            >
              {onSelect && (
                <td className="py-2.5 pl-5">
                  <input
                    type="checkbox"
                    aria-label={`Select ${rowName?.(row) ?? 'row'}`}
                    checked={selected?.has(row.id) ?? false}
                    onChange={(e) => toggle([row.id], e.target.checked)}
                    className="block h-4 w-4 accent-[rgb(var(--primary))]"
                  />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} className={clsx('px-3 py-2.5 align-middle text-sm first:pl-5 last:pr-5', c.className)}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <ul aria-label={label} className="divide-y md:hidden">
        {rows.map((row) => (
          <li key={row.id} onClick={(e) => !isControl(e) && onOpen?.(row)} className={clsx('px-4 py-3', onOpen && 'cursor-pointer active:bg-hover/50')}>
            {onSelect ? (
              <div className="flex gap-3">
                <label className="-m-2 flex h-9 w-9 shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    aria-label={`Select ${rowName?.(row) ?? 'row'}`}
                    checked={selected?.has(row.id) ?? false}
                    onChange={(e) => toggle([row.id], e.target.checked)}
                    className="h-[18px] w-[18px] accent-[rgb(var(--primary))]"
                  />
                </label>
                <div className="min-w-0 flex-1">{card(row)}</div>
              </div>
            ) : (
              card(row)
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function Pagination({ page, totalPages, total, noun, onPage }: { page: number; totalPages: number; total: number; noun: string; onPage: (page: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t px-4 py-2 text-sm text-fg-2 sm:px-5">
      <span>
        {total.toLocaleString('en')} {noun}
      </span>
      <span className="flex items-center gap-1">
        <IconButton icon={ChevronLeft} label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
        <span className="tabular-nums">
          Page {page} of {Math.max(1, totalPages)}
        </span>
        <IconButton icon={ChevronRight} label="Next page" disabled={page >= totalPages} onClick={() => onPage(page + 1)} />
      </span>
    </div>
  );
}

/** One row of filters. On phones the search stays and everything else moves into a bottom sheet. */
export function FilterBar({ search, children, active, onClear, extra }: { search?: React.ReactNode; children?: React.ReactNode; active: number; onClear: () => void; extra?: React.ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const isWide = useMediaQuery('(min-width: 48rem)');
  return (
    <div className="flex flex-wrap items-center gap-2">
      {search && <div className="min-w-0 has-[input[type=search]]:flex-1 has-[input[type=search]]:basis-40 md:max-w-xs">{search}</div>}
      {isWide ? (
        children
      ) : (
        <>
          {children && (
            <Button icon={SlidersHorizontal} onClick={() => setOpen(true)}>
              Filters{active > 0 && ` (${active})`}
            </Button>
          )}
          <BottomSheet
            isOpen={isOpen}
            onClose={() => setOpen(false)}
            title="Filters"
            footer={
              <>
                {active > 0 && <Button onClick={onClear}>Clear filters</Button>}
                <Button variant="primary" onClick={() => setOpen(false)}>
                  Show results
                </Button>
              </>
            }
          >
            <div className="grid gap-3 [&_select]:!w-full">{children}</div>
          </BottomSheet>
        </>
      )}
      {isWide && active > 0 && (
        <Button variant="ghost" onClick={onClear}>
          Clear filters
        </Button>
      )}
      {extra && <div className="flex items-center gap-2 max-md:has-[>.hidden]:hidden md:ml-auto">{extra}</div>}
    </div>
  );
}

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(true); // first render matches the server's
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** Small set of exclusive options with a sliding marker. */
export function Segmented<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: string; icon?: React.ReactNode }[] }) {
  const index = options.findIndex((o) => o.value === value);
  return (
    <div role="group" aria-label={label} className="relative inline-grid h-11 auto-cols-fr grid-flow-col rounded border bg-canvas p-[3px] sm:h-9">
      <span
        aria-hidden
        className={clsx('absolute inset-y-[3px] left-[3px] rounded-sm bg-raised shadow-sm ring-1 ring-line-strong transition-transform duration-200', index < 0 && 'opacity-0')}
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${Math.max(0, index) * 100}%)` }}
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx('relative flex items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-3 text-sm font-medium transition-colors', value === o.value ? 'text-fg' : 'text-fg-2 hover:text-fg')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const RANGE_OPTIONS = [
  { value: '1h', label: 'Last hour' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

type Range = { range: string; from: string | null; to: string | null };

/** Presets, or a custom start and end entered in the browser's own timezone. */
export function DateRangePicker({ value, onChange, anyTime }: { value: Range; onChange: (range: Range) => void; anyTime?: boolean }) {
  const format = useFormatDate();
  const [draft, setDraft] = useState({ from: '', to: '' });
  const day = (d: string) => format(d, { month: 'short', day: 'numeric' });
  const options = anyTime ? [{ value: '', label: 'Any time' }, ...RANGE_OPTIONS] : RANGE_OPTIONS;
  const label = value.from
    ? `${day(value.from)} – ${value.to ? day(value.to) : 'now'}`
    : options.find((o) => o.value === value.range)?.label ?? 'Date range';
  const isInvalid = !!draft.from && !!draft.to && draft.from >= draft.to;

  return (
    <Popover
      label="Date range"
      align="start"
      className="w-72"
      trigger={(props) => (
        <Button icon={CalendarRange} {...props}>
          {label}
        </Button>
      )}
    >
      {(close) => (
        <>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={!value.from && value.range === o.value}
              onClick={() => {
                onChange({ range: o.value, from: null, to: null });
                close();
              }}
              className="flex min-h-[40px] w-full items-center justify-between rounded px-2.5 text-sm hover:bg-hover aria-pressed:font-semibold sm:min-h-[34px]"
            >
              {o.label}
              {!value.from && value.range === o.value && <span aria-hidden>✓</span>}
            </button>
          ))}
          <form
            className="mt-1 grid gap-3 border-t p-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.from || isInvalid) return;
              onChange({ range: '', from: new Date(draft.from).toISOString(), to: draft.to ? new Date(draft.to).toISOString() : null });
              close();
            }}
          >
            <Field label="From">{(p) => <Input {...p} type="datetime-local" required value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />}</Field>
            <Field label="To" error={isInvalid ? 'Choose a time after the start.' : null}>
              {(p) => <Input {...p} type="datetime-local" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}
            </Field>
            <Button type="submit" size="sm">
              Apply custom range
            </Button>
          </form>
        </>
      )}
    </Popover>
  );
}
