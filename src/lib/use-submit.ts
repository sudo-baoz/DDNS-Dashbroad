'use client';

import { useCallback, useRef, useState } from 'react';

/** Runs one request at a time: a second click while the first is on its way does nothing. */
export function useSubmit() {
  const isBusy = useRef(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const submit = useCallback(async (work: () => Promise<unknown>) => {
    if (isBusy.current) return;
    isBusy.current = true;
    setState({ busy: true, error: null });
    let error: string | null = null;
    try {
      await work();
    } catch (err: any) {
      error = err.message || 'Something went wrong.';
    }
    isBusy.current = false;
    setState({ busy: false, error });
  }, []);
  const clear = useCallback(() => setState((s) => ({ ...s, error: null })), []);
  return { ...state, submit, clear };
}
