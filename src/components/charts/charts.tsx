'use client';

import React, { useId, useState } from 'react';
import clsx from 'clsx';
import type { Analytics } from '@/lib/analytics';
import { formatMs, formatRate } from '@/lib/format';
import { useFormatDate } from '../ui/display';
import { FloatingCard } from '../ui/overlay';

type Bucket = Analytics['buckets'][number];
type Cell = Analytics['jobs'][number]['cells'][number];

const HOUR = 3_600_000;

/** Names a bucket no more precisely than its size allows. */
export function useBucketLabel(bucketMs: number) {
  const format = useFormatDate();
  return (start: string) => {
    const time = { hour: '2-digit', minute: '2-digit' } as const;
    const day = { month: 'short', day: 'numeric' } as const;
    if (bucketMs >= 24 * HOUR) return format(start, day);
    const end = new Date(new Date(start).getTime() + bucketMs);
    return `${format(start, { ...day, ...time })} – ${format(end, time)}`;
  };
}

/** Axis labels: at most six, and whole days as soon as a bucket is longer than an hour. */
function useTicks(buckets: Bucket[], bucketMs: number) {
  const format = useFormatDate();
  if (bucketMs <= HOUR || bucketMs >= 24 * HOUR) {
    const every = Math.ceil(buckets.length / 6);
    const time = bucketMs <= HOUR ? ({ hour: '2-digit', minute: '2-digit' } as const) : ({ month: 'short', day: 'numeric' } as const);
    return buckets.map((b, i) => (i % every === Math.floor(every / 2) ? format(b.start, time) : null));
  }
  const day = (b: Bucket) => format(b.start, { month: 'short', day: 'numeric' });
  const starts = buckets.flatMap((b, i) => (i > 0 && day(b) !== day(buckets[i - 1]) ? [i] : []));
  const every = Math.ceil(starts.length / 5);
  return buckets.map((b, i) => (starts.includes(i) && starts.indexOf(i) % every === 0 ? day(b) : null));
}

/** One tab stop for a whole row of columns: point, touch, or use the arrow keys to read each one. */
function useScrubber(count: number, label: string, describe: (index: number) => string) {
  const [active, setActive] = useState<{ index: number; x: number; y: number } | null>(null);
  const show = (el: Element, index: number) => {
    const box = el.getBoundingClientRect();
    setActive({ index, x: box.left + ((index + 0.5) * box.width) / count, y: box.top });
  };
  const index = Math.min(active?.index ?? count - 1, count - 1);
  const onPointer = (e: React.PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.floor(((e.clientX - box.left) / box.width) * count);
    show(e.currentTarget, Math.min(count - 1, Math.max(0, at)));
  };
  return {
    active: active ? { ...active, index } : null,
    props: {
      tabIndex: 0,
      role: 'slider',
      'aria-label': label,
      'aria-valuemin': 1,
      'aria-valuemax': count,
      'aria-valuenow': index + 1,
      'aria-valuetext': describe(index),
      onPointerMove: onPointer,
      onPointerDown: onPointer,
      onPointerLeave: () => setActive(null),
      onFocus: (e: React.FocusEvent) => e.currentTarget.matches(':focus-visible') && show(e.currentTarget, index),
      onBlur: () => setActive(null),
      onKeyDown: (e: React.KeyboardEvent) => {
        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: count - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        show(e.currentTarget, Math.min(count - 1, Math.max(0, next)));
      },
    },
  };
}

const SERIES = [
  { key: 'failed', label: 'Failed', color: 'var(--chart-failed)' },
  { key: 'success', label: 'Updated', color: 'var(--chart-updated)' },
  { key: 'noChange', label: 'No change', color: 'var(--chart-unchanged)' },
] as const;

const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden className="block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: `rgb(${color})` }} />
);

/** Round upper bound for an axis with four steps of whole numbers. */
export function niceMax(max: number): number {
  if (max <= 4) return 4;
  const size = 10 ** Math.floor(Math.log10(max));
  return [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 6, 8, 10].map((m) => m * size).find((m) => m >= max && m % 4 === 0) ?? Math.ceil(max / 4) * 4;
}

/** Runs over time, stacked by result. */
export function ActivityChart({ data, className = 'h-56' }: { data: Analytics; className?: string }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [isTable, setTable] = useState(false);
  const { buckets } = data;
  const label = useBucketLabel(data.window.bucketMs);
  const shown = SERIES.filter((s) => !hidden.includes(s.key));
  const height = (b: Bucket) => shown.reduce((n, s) => n + b[s.key], 0);
  const max = niceMax(Math.max(...buckets.map(height)));
  const describe = (i: number) => {
    const b = buckets[i];
    if (!b) return '';
    return `${label(b.start)}: ${b.total ? SERIES.map((s) => `${b[s.key]} ${s.label.toLowerCase()}`).join(', ') : 'no runs'}`;
  };
  const { active, props } = useScrubber(buckets.length, 'Runs over time', describe);
  const hovered = active && buckets[active.index];
  const ticks = useTicks(buckets, data.window.bucketMs);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-1 gap-y-1">
        {[...SERIES].reverse().map((s) => {
          const off = hidden.includes(s.key);
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={!off}
              onClick={() => setHidden(off ? hidden.filter((k) => k !== s.key) : [...hidden, s.key])}
              className={clsx('flex h-9 items-center gap-2 rounded px-2 text-sm hover:bg-hover sm:h-7', off ? 'text-fg-3 line-through' : 'text-fg-2')}
            >
              <span className={clsx(off && 'opacity-30')}>
                <Swatch color={s.color} />
              </span>
              {s.label}
            </button>
          );
        })}
        <button type="button" onClick={() => setTable(!isTable)} className="ml-auto h-9 rounded px-2 text-sm text-fg-2 hover:bg-hover hover:text-fg sm:h-7">
          {isTable ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {isTable ? (
        <div className={clsx('overflow-y-auto', className)} tabIndex={0} role="region" aria-label="Runs over time, table">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface text-fg-3">
              <tr>
                {['Period', 'No change', 'Updated', 'Failed', 'Average'].map((h) => (
                  <th key={h} scope="col" className="py-1.5 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {buckets.map((b) => (
                <tr key={b.start}>
                  <th scope="row" className="py-1.5 pr-3 font-normal">
                    {label(b.start)}
                  </th>
                  <td>{b.noChange}</td>
                  <td>{b.success}</td>
                  <td>{b.failed}</td>
                  <td>{formatMs(b.avgDurationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={clsx('flex flex-col', className)}>
          <div className="relative ml-9 min-h-0 flex-1">
            {[4, 3, 2, 1, 0].map((step) => (
              <div key={step} aria-hidden className="absolute inset-x-0 border-t border-line" style={{ bottom: `${step * 25}%` }}>
                <span className="absolute -left-9 -top-2 w-7 text-right text-xs tabular-nums text-fg-3">{((max * step) / 4).toLocaleString('en', { notation: 'compact' })}</span>
              </div>
            ))}
            <div {...props} className="absolute inset-0 flex touch-pan-y rounded-sm">
              {buckets.map((b, i) => (
                <div key={b.start} className={clsx('flex min-w-0 flex-1 flex-col justify-end gap-[2px]', active?.index === i && 'bg-hover/70')}>
                  {shown.map(
                    (s, layer) =>
                      b[s.key] > 0 && (
                        <span
                          key={s.key}
                          className={clsx('mx-auto w-4/5 max-w-[28px]', shown.slice(0, layer).every((above) => !b[above.key]) && 'rounded-t-[4px]')}
                          style={{ height: `${(b[s.key] / max) * 100}%`, minHeight: 2, background: `rgb(${s.color})` }}
                        />
                      )
                  )}
                </div>
              ))}
            </div>
          </div>
          <div aria-hidden className="ml-9 mt-1.5 flex text-xs text-fg-3">
            {buckets.map((b, i) => (
              <span key={b.start} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">
                {ticks[i]}
              </span>
            ))}
          </div>
        </div>
      )}
      <FloatingCard at={active}>
        {hovered && (
          <div className="min-w-[150px] space-y-1">
            <p className="font-medium">{label(hovered.start)}</p>
            {[...SERIES].reverse().map((s) => (
              <p key={s.key} className="flex items-center gap-2 text-fg-2">
                <Swatch color={s.color} />
                {s.label}
                <span className="ml-auto font-medium tabular-nums text-fg">{hovered[s.key].toLocaleString('en')}</span>
              </p>
            ))}
            <p className="flex justify-between gap-4 border-t pt-1 text-fg-2">
              Average time <span className="tabular-nums text-fg">{formatMs(hovered.avgDurationMs)}</span>
            </p>
          </div>
        )}
      </FloatingCard>
    </div>
  );
}

/** Splits a series at missing values, so a gap in the data is a gap in the line. */
function segments(values: (number | null)[], y: (v: number) => number): string {
  const step = 100 / values.length;
  return values
    .map((v, i) => {
      if (v === null) return '';
      const isStart = i === 0 || values[i - 1] === null;
      const isLone = isStart && (i === values.length - 1 || values[i + 1] === null);
      const x = (i + 0.5) * step;
      return `${isStart ? 'M' : 'L'}${x.toFixed(2)} ${y(v).toFixed(2)}${isLone ? `h${(step / 4).toFixed(2)}` : ''}`;
    })
    .join('');
}

export function LineChart({
  buckets,
  bucketMs,
  value,
  format,
  min,
  max,
  name,
  color = 'var(--chart-unchanged)',
  className = 'h-44',
}: {
  buckets: Bucket[];
  bucketMs: number;
  value: (b: Bucket) => number | null;
  format: (v: number | null) => string;
  min: number;
  max: number;
  name: string;
  color?: string;
  className?: string;
}) {
  const label = useBucketLabel(bucketMs);
  const values = buckets.map(value);
  const y = (v: number) => 100 - ((v - min) / (max - min)) * 100;
  const text = (i: number) => (buckets[i] ? `${label(buckets[i].start)}: ${values[i] === null ? 'no runs' : format(values[i])}` : '');
  const { active, props } = useScrubber(buckets.length, name, text);
  const at = active && values[active.index];
  const ticks = useTicks(buckets, bucketMs);

  return (
    <div className={clsx('flex flex-col', className)}>
      <div className="relative ml-12 min-h-0 flex-1">
        {[1, 0.5, 0].map((step) => (
          <div key={step} aria-hidden className="absolute inset-x-0 border-t border-line" style={{ bottom: `${step * 100}%` }}>
            <span className="absolute -left-12 -top-2 w-10 whitespace-nowrap text-right text-xs tabular-nums text-fg-3">{format(min + (max - min) * step)}</span>
          </div>
        ))}
        <div {...props} className="absolute inset-0 touch-pan-y rounded-sm">
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
            <path d={segments(values, y)} fill="none" stroke={`rgb(${color})`} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {active && <span aria-hidden className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${((active.index + 0.5) * 100) / buckets.length}%` }} />}
          {active && at !== null && at !== undefined && (
            <span
              aria-hidden
              className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface"
              style={{ left: `${((active.index + 0.5) * 100) / buckets.length}%`, top: `${y(at)}%`, background: `rgb(${color})` }}
            />
          )}
        </div>
      </div>
      <div aria-hidden className="ml-12 mt-1.5 flex text-xs text-fg-3">
        {buckets.map((b, i) => (
          <span key={b.start} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
            {ticks[i]}
          </span>
        ))}
      </div>
      <FloatingCard at={active}>{active && text(active.index)}</FloatingCard>
    </div>
  );
}

/** Shape of a series beside its current value. Decorative: the value itself is in the text. */
export function Sparkline({ values, className }: { values: (number | null)[]; className?: string }) {
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) return null;
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const y = (v: number) => (high === low ? 50 : 92 - ((v - low) / (high - low)) * 84);
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className={clsx('h-6 w-20 overflow-visible', className)}>
      <path d={segments(values, y)} fill="none" stroke="rgb(var(--fg-3))" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function cellText(cell: Cell): string {
  if (!cell) return 'No data';
  const runs = `${cell.total} ${cell.total === 1 ? 'run' : 'runs'}`;
  if (!cell.failed) return `${runs}, ${cell.success ? `${cell.success} updated DNS` : 'no change needed'}`;
  return `${cell.failed} of ${runs} failed${cell.error ? `. ${cell.error}` : ''}`;
}

/**
 * Results of a job over time. It shows runs that took place, not uptime: periods without runs stay
 * empty. Height repeats what color says, so failures stand out without seeing red.
 */
export function HistoryBar({ job, window: w, mask = (s) => s }: { job: Analytics['jobs'][number]; window: Analytics['window']; mask?: (text: string) => string }) {
  const label = useBucketLabel(w.bucketMs);
  const id = useId();
  const start = (i: number) => new Date(new Date(w.from).getTime() + i * w.bucketMs).toISOString();
  const text = (i: number) => `${label(start(i))}: ${mask(cellText(job.cells[i]))}`;
  const { active, props } = useScrubber(job.cells.length, `Run history of ${job.name}`, text);
  return (
    <div>
      <div {...props} id={id} className="flex h-8 touch-pan-y items-end gap-[2px] rounded-sm sm:gap-[3px]">
        {job.cells.map((cell, i) => {
          const tone = !cell ? 'h-1.5 bg-line-strong' : cell.failed === cell.total ? 'h-full bg-bad' : cell.failed ? 'h-full bg-warn' : 'h-2/3 bg-ok';
          return <span key={i} className={clsx('min-w-0 flex-1 rounded-[2px]', tone, active?.index === i && 'outline outline-2 outline-fg')} />;
        })}
      </div>
      <FloatingCard at={active}>
        {active && (
          <>
            <p className="font-medium">{label(start(active.index))}</p>
            <p className="text-fg-2">{mask(cellText(job.cells[active.index]))}</p>
            {job.cells[active.index] && <p className="text-fg-3">Average {formatMs(job.cells[active.index]?.avgDurationMs)}</p>}
          </>
        )}
      </FloatingCard>
    </div>
  );
}

export function HistoryLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-3">
      {[
        ['h-2 bg-ok', 'All runs succeeded'],
        ['h-3 bg-warn', 'Some failed'],
        ['h-3 bg-bad', 'All failed'],
        ['h-1 bg-line-strong', 'No data'],
      ].map(([tone, text]) => (
        <li key={text} className="flex items-center gap-1.5">
          <span aria-hidden className={clsx('w-1.5 rounded-[2px]', tone)} />
          {text}
        </li>
      ))}
    </ul>
  );
}

export const rateSummary = (c: { total: number; failed: number; successRate: number | null }) =>
  c.total === 0 ? 'No data' : `${formatRate(c.successRate)}${c.failed ? `, ${c.failed} failed` : ''}`;
