'use client';

import { useCallback } from 'react';
import { useSearchParams } from 'next/navigation';

/** Opening one of these adds a history entry, so the Back button closes it instead of leaving the page. */
const DETAILS = ['record', 'job', 'agent', 'domain', 'event'];

/** Filters and open drawers live in the URL, so a reload or a shared link shows the same view. */
export function useUrlState() {
  const params = useSearchParams();
  const update = useCallback((patch: Record<string, string | null | undefined>) => {
    const now = new URLSearchParams(window.location.search);
    const isDetail = Object.keys(patch).every((key) => DETAILS.includes(key));
    if (isDetail && window.history.state?.isDetail && !Object.values(patch).some(Boolean)) {
      window.history.back(); // closing undoes the entry that opening added
      return;
    }
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const search = next.toString();
    const url = search ? `?${search}` : window.location.pathname;
    if (isDetail && !DETAILS.some((key) => now.has(key))) window.history.pushState({ isDetail: true }, '', url);
    else window.history.replaceState({ isDetail: window.history.state?.isDetail && DETAILS.some((key) => next.has(key)) }, '', url);
  }, []);
  return [params, update] as const;
}
