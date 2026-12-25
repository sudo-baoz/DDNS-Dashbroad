'use client';

import React, { useState } from 'react';
import { useSubmit } from '@/lib/use-submit';
import { Button } from '../ui/button';
import { UnsavedGuard } from '../shell/UnsavedGuard';
import { StatusIndicator } from '../ui/display';

/**
 * Edits on top of saved values. Values that arrive while editing show through in every field that
 * was not touched, and cancelling simply drops the edits.
 */
export function useDraft<T extends Record<string, any>>(saved: T) {
  const [draft, setDraft] = useState<Partial<T>>({});
  const changed = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== saved[k])) as Partial<T>;
  return {
    value: { ...saved, ...draft } as T,
    changed,
    isDirty: Object.keys(changed).length > 0,
    set: (patch: Partial<T>) => setDraft((d) => ({ ...d, ...patch })),
    reset: () => setDraft({}),
  };
}

/** Appears with the first change and stays in view until it is saved or cancelled. */
export function SaveBar({ isDirty, isInvalid, onSave, onCancel, label = 'Save changes' }: { isDirty: boolean; isInvalid?: boolean; onSave: () => Promise<unknown>; onCancel: () => void; label?: string }) {
  const { busy, error, submit, clear } = useSubmit();
  return (
    <>
      <UnsavedGuard when={isDirty} />
      {isDirty && (
        <div role="region" aria-label="Unsaved changes" className="sticky bottom-[calc(var(--bottom-nav-height)+12px)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-strong bg-raised px-4 py-3 shadow-overlay">
          <div className="min-w-0 text-sm" role="status">
            {error ? (
              <StatusIndicator tone="bad" className="!items-start !whitespace-normal">{error}</StatusIndicator>
            ) : isInvalid ? (
              <StatusIndicator tone="warn">Fix the marked fields to save</StatusIndicator>
            ) : (
              'You have unsaved changes'
            )}
          </div>
          <div className="ml-auto flex gap-2">
            <Button disabled={busy} onClick={() => { clear(); onCancel(); }}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={isInvalid} onClick={() => submit(onSave)}>
              {label}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

const COMMON = ['UTC', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Ho_Chi_Minh', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney'];
/** Every zone this browser knows, plus the ones offered before, which some browsers list under older names. */
export const timezones = (current: string) => [...new Set([...COMMON, ...Intl.supportedValuesOf('timeZone'), current])].sort();
