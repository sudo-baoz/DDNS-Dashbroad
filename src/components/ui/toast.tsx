'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { usePrefs } from '../Providers';

export type ToastType = 'success' | 'error' | 'info' | 'warning';
type ToastApi = Record<ToastType, (message: string) => void>;

const ICONS = {
  success: <CheckCircle2 className="text-ok-text" />,
  error: <XCircle className="text-bad-text" />,
  warning: <AlertTriangle className="text-warn-text" />,
  info: <Info className="text-primary-text" />,
};

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; type: ToastType; message: string }[]>([]);
  const nextId = useRef(0);
  const region = useRef<HTMLDivElement>(null);
  const { mask } = usePrefs();

  const remove = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const add = useCallback(
    (type: ToastType, message: string) => {
      const id = nextId.current++;
      // A repeated message replaces the old one; at most three stay on screen
      setToasts((all) => [...all.filter((t) => t.message !== message).slice(-2), { id, type, message }]);
      setTimeout(() => remove(id), type === 'error' ? 8000 : 4500);
    },
    [remove]
  );
  const toast = useMemo<ToastApi>(
    () => ({
      success: (m) => add('success', m),
      error: (m) => add('error', m),
      info: (m) => add('info', m),
      warning: (m) => add('warning', m),
    }),
    [add]
  );

  // A popover joins the browser's top layer, which keeps toasts above an open <dialog>
  useEffect(() => {
    const el = region.current as any;
    if (!el?.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        ref={region}
        data-testid="toasts"
        {...{ popover: 'manual' }}
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-auto bottom-[calc(var(--bottom-nav-height)+12px)] left-3 right-3 m-0 w-auto overflow-visible border-0 bg-transparent p-0 sm:left-auto sm:right-5 sm:w-96"
      >
        <div className="flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto flex items-start gap-3 rounded-lg border border-line-strong bg-raised p-3 text-fg shadow-overlay [animation:toast-in_200ms_var(--ease)] [&>svg]:mt-0.5 [&>svg]:h-[18px] [&>svg]:w-[18px] [&>svg]:shrink-0"
            >
              {ICONS[t.type]}
              <p className="min-w-0 flex-1 break-words text-sm">{mask(t.message)}</p>
              <button onClick={() => remove(t.id)} aria-label="Dismiss" className="-m-1 rounded p-1 text-fg-3 hover:text-fg">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error('useToast must be used within ToastProvider');
  return toast;
}
