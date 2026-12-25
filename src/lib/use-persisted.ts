'use client';

import { useCallback, useSyncExternalStore } from 'react';

const CHANGE = 'pulsedns:storage';

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange); // other tabs
  window.addEventListener(CHANGE, onChange); // this tab
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage blocked by the browser
  }
}

export function writePersisted(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not saved; the event still updates nothing, which matches a browser without storage
  }
  window.dispatchEvent(new Event(CHANGE));
}

/** A string kept in this browser's localStorage and shared by every component that reads the key. */
export function usePersisted<T extends string>(key: string, fallback: T): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => (read(key) as T | null) ?? fallback,
    () => fallback
  );
  return [value, useCallback((next: T) => writePersisted(key, next), [key])];
}
