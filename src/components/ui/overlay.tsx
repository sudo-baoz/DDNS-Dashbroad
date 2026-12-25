'use client';

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { X, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { Button, IconButton } from './button';

// Margins are important: a parent's space-y utility would otherwise move the dialog
const LAYOUT = {
  modal: '!m-auto w-[calc(100%-2rem)] max-h-[calc(100dvh-2rem)] rounded-xl border border-line-strong',
  drawer: '!m-0 !ml-auto h-dvh w-full border-l border-line-strong sm:max-w-[540px]',
  sheet: '!m-0 !mt-auto w-full max-h-[85dvh] rounded-t-xl border-t border-line-strong pb-[env(safe-area-inset-bottom)]',
};

interface OverlayProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Ask before closing, because the content has unsaved input. */
  dirty?: boolean;
  className?: string;
}

/**
 * Base of every dialog, drawer and sheet. The native <dialog> element provides the focus trap,
 * Escape, focus restoration and the inert page behind it.
 */
function Overlay({ kind, isOpen, onClose, title, description, children, footer, dirty, className }: OverlayProps & { kind: keyof typeof LAYOUT }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [isMounted, setMounted] = useState(isOpen);
  const [isAsking, setAsking] = useState(false);
  const latest = useRef({ title, description, children, footer });
  if (isOpen) latest.current = { title, description, children, footer }; // keep the content while closing
  if (isOpen && !isMounted) setMounted(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (isOpen) {
      delete el.dataset.closing;
      if (!el.open) {
        el.showModal();
        el.querySelector<HTMLElement>('[data-autofocus]')?.focus();
      }
      return;
    }
    setAsking(false);
    el.dataset.closing = '';
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => {
      el.close();
      setMounted(false);
    }, still ? 0 : 150);
    return () => clearTimeout(timer);
  }, [isOpen, isMounted]);

  const requestClose = useCallback(() => (dirty ? setAsking(true) : onClose()), [dirty, onClose]);

  if (!isMounted) return null;
  const content = latest.current;
  return (
    <dialog
      ref={ref}
      data-kind={kind}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onClose={() => isOpen && onClose()}
      onMouseDown={(e) => {
        if (e.target !== ref.current) return;
        const box = ref.current.getBoundingClientRect();
        const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
        if (!inside) requestClose();
      }}
      className={clsx('overlay flex-col overflow-hidden !bg-surface shadow-overlay open:flex', LAYOUT[kind], className)}
    >
      <header className="flex shrink-0 items-start justify-between gap-4 border-b py-3 pl-5 pr-3">
        <div className="min-w-0 py-1.5">
          <h2 id={titleId} className="break-words text-lg font-semibold">
            {content.title}
          </h2>
          {content.description && <div className="mt-0.5 text-sm text-fg-2">{content.description}</div>}
        </div>
        <IconButton icon={X} label="Close" onClick={requestClose} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">{content.children}</div>
      {isAsking ? (
        <footer role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t bg-raised px-5 py-3">
          <span className="text-sm font-medium">Discard your changes?</span>
          <span className="flex gap-2">
            <Button onClick={() => setAsking(false)}>Keep editing</Button>
            <Button variant="danger" onClick={onClose}>
              Discard
            </Button>
          </span>
        </footer>
      ) : (
        content.footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t bg-raised px-5 py-3">{content.footer}</footer>
      )}
    </dialog>
  );
}

/** `size="form"` fills the screen on phones, where a floating form would leave no room for the keyboard. */
export function Modal({ size = 'form', className, ...props }: OverlayProps & { size?: 'form' | 'small' | 'wide' }) {
  const sizes = {
    small: 'max-w-md',
    form: 'max-w-xl max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none max-sm:border-0',
    wide: 'max-w-3xl max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none max-sm:border-0',
  };
  return <Overlay kind="modal" className={clsx('overlay-modal', sizes[size], className)} {...props} />;
}
export const SideDrawer = (props: OverlayProps) => <Overlay kind="drawer" {...props} />;
export const BottomSheet = (props: OverlayProps) => <Overlay kind="sheet" {...props} />;

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  isDestructive?: boolean;
  isLoading?: boolean;
  children?: React.ReactNode;
}

export function ConfirmDialog({ isOpen, onClose, onConfirm, title, message, confirmLabel, isDestructive, isLoading, children }: ConfirmDialogProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size="small"
      footer={
        <>
          <Button onClick={onClose} disabled={isLoading} data-autofocus>
            Cancel
          </Button>
          <Button variant={isDestructive ? 'danger' : 'primary'} onClick={onConfirm} loading={isLoading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="break-words text-fg-2">{message}</div>
      {children && <div className="mt-4">{children}</div>}
    </Modal>
  );
}

/** Popover on the native Popover API: light dismiss, Escape and stacking come from the browser. */
export function Popover({
  trigger,
  children,
  align = 'end',
  className,
  role = 'dialog',
  label,
  onOpenChange,
}: {
  trigger: (props: { popovertarget: string; 'aria-expanded': boolean; 'aria-haspopup': 'dialog' | 'menu' }) => React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  align?: 'start' | 'end';
  className?: string;
  role?: 'dialog' | 'menu';
  label: string;
  onOpenChange?: (open: boolean) => void;
}) {
  const id = `pop${useId().replace(/:/g, '')}`;
  const panel = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  const notify = useRef(onOpenChange);
  notify.current = onOpenChange;

  useEffect(() => {
    const el = panel.current as any;
    const place = () => {
      const anchor = document.querySelector(`[popovertarget="${id}"]`)?.getBoundingClientRect();
      if (!anchor) return;
      const below = window.innerHeight - anchor.bottom - 16;
      const isUp = below < 260 && anchor.top > below;
      const width = Math.min(el.offsetWidth, window.innerWidth - 16);
      const wanted = align === 'end' ? anchor.right - width : anchor.left;
      Object.assign(el.style, {
        inset: 'auto',
        left: `${Math.min(Math.max(8, wanted), window.innerWidth - width - 8)}px`,
        top: isUp ? 'auto' : `${anchor.bottom + 6}px`,
        bottom: isUp ? `${window.innerHeight - anchor.top + 6}px` : 'auto',
        maxHeight: `${isUp ? anchor.top - 16 : below}px`,
        visibility: 'visible',
      });
    };
    const onScroll = (e: Event) => !el.contains(e.target as Node) && el.hidePopover();
    const onToggle = (e: any) => {
      const open = e.newState === 'open';
      setOpen(open);
      notify.current?.(open);
      if (!open) {
        el.style.visibility = 'hidden';
        window.removeEventListener('scroll', onScroll, true);
        return;
      }
      place();
      if (role === 'menu') el.querySelector('[role^="menuitem"]')?.focus();
      window.addEventListener('scroll', onScroll, true);
    };
    el.addEventListener('toggle', onToggle);
    return () => {
      el.removeEventListener('toggle', onToggle);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [id, align, role]);

  const close = () => (panel.current as any)?.hidePopover();
  return (
    <>
      {trigger({ popovertarget: id, 'aria-expanded': isOpen, 'aria-haspopup': role })}
      <div
        ref={panel}
        id={id}
        {...{ popover: 'auto' }}
        role={role}
        aria-label={label}
        style={{ visibility: 'hidden' }}
        className={clsx('menu max-w-[calc(100vw-16px)] overflow-y-auto', className)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
          const at = items.indexOf(document.activeElement as HTMLElement);
          const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key] as number;
          items[(to + items.length) % items.length]?.focus();
        }}
      >
        {typeof children === 'function' ? children(close) : children}
      </div>
    </>
  );
}

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  href?: string;
  tone?: 'danger';
  disabled?: boolean;
  /** Turns the item into a checkbox that leaves the menu open. */
  checked?: boolean;
}

export function DropdownMenu({ label, items, trigger, align }: { label: string; items: (MenuItem | false)[]; trigger: Parameters<typeof Popover>[0]['trigger']; align?: 'start' | 'end' }) {
  return (
    <Popover trigger={trigger} role="menu" label={label} align={align} className="min-w-[190px]">
      {(close) =>
        items.filter((i): i is MenuItem => !!i).map(({ icon: Icon, ...item }) => {
          const className = clsx(
            'flex min-h-[40px] w-full items-center gap-2.5 rounded px-2.5 text-left text-sm outline-none hover:bg-hover focus-visible:bg-hover disabled:opacity-50 sm:min-h-[34px]',
            item.tone === 'danger' ? 'text-bad-text' : 'text-fg'
          );
          const body = (
            <>
              {item.checked !== undefined && (
                <span aria-hidden className={clsx('flex h-4 w-4 items-center justify-center rounded-sm border text-[11px] leading-none', item.checked ? 'border-primary bg-primary text-white' : 'border-control')}>
                  {item.checked && '✓'}
                </span>
              )}
              {Icon && <Icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden />}
              {item.label}
            </>
          );
          if (item.href) {
            return (
              <Link key={item.label} role="menuitem" href={item.href} onClick={close} className={className}>
                {body}
              </Link>
            );
          }
          return (
            <button
              key={item.label}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              disabled={item.disabled}
              className={className}
              onClick={() => {
                if (item.checked === undefined) close();
                item.onSelect?.();
              }}
            >
              {body}
            </button>
          );
        })
      }
    </Popover>
  );
}

/** Text or details shown beside a point on screen. Purely visual: the trigger needs its own accessible text. */
export function FloatingCard({ at, children }: { at: { x: number; y: number } | null; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    // Inside an open <dialog>, only its own descendants are visible
    const dialogs = document.querySelectorAll('dialog[open]');
    setHost(dialogs[dialogs.length - 1] ?? document.body);
  }, [at === null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = ref.current;
    if (!el || !at) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.min(Math.max(8, at.x - width / 2), window.innerWidth - width - 8);
    const top = at.y - height - 10 < 8 ? at.y + 22 : at.y - height - 10;
    el.style.transform = `translate(${left}px, ${top}px)`;
    el.style.opacity = '1';
  });

  if (!at || !host) return null;
  return createPortal(
    <div ref={ref} aria-hidden style={{ opacity: 0 }} className="pointer-events-none fixed left-0 top-0 z-toast max-w-[min(320px,calc(100vw-16px))] rounded border border-line-strong bg-raised px-3 py-2 text-sm text-fg shadow-overlay">
      {children}
    </div>,
    host
  );
}

/** Tooltip for hover and keyboard focus. */
export function Tooltip({ text, children, className, side = 'top' }: { text: React.ReactNode; children: React.ReactNode; className?: string; side?: 'top' | 'right' }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const show = (e: React.SyntheticEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(side === 'right' ? { x: box.right + 60, y: box.bottom + 4 } : { x: box.left + box.width / 2, y: box.top });
  };
  return (
    <span className={className} onMouseEnter={show} onFocus={show} onMouseLeave={() => setAt(null)} onBlur={() => setAt(null)} onClick={() => setAt(null)}>
      {children}
      <FloatingCard at={text ? at : null}>{text}</FloatingCard>
    </span>
  );
}
