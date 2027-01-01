'use client';

import React, { forwardRef, useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { usePrefs } from '../Providers';
import { useToast } from './toast';

const VARIANTS = {
  primary: 'bg-primary text-white hover:bg-primary-hover',
  secondary: 'border border-line-strong bg-surface text-fg hover:bg-hover',
  ghost: 'text-fg-2 hover:bg-hover hover:text-fg',
  danger: 'bg-[#c42b2b] text-white hover:bg-[#ab2424]',
};
const SIZES = {
  sm: 'h-9 px-3 text-sm sm:h-8 sm:px-2.5',
  md: 'h-11 px-4 text-base sm:h-9 sm:px-3.5',
};

export function buttonClass(variant: keyof typeof VARIANTS = 'secondary', size: keyof typeof SIZES = 'md') {
  return clsx(
    'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded font-medium transition-[background-color,color,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50',
    VARIANTS[variant],
    SIZES[size]
  );
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  icon?: LucideIcon;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, icon: Icon, loading, disabled, className, children, type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(buttonClass(variant, size), className)}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : Icon && <Icon className="h-4 w-4" aria-hidden />}
      {children}
    </button>
  );
});

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  /** Accessible name, also shown as the native tooltip. */
  label: string;
  loading?: boolean;
  tone?: 'default' | 'danger';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon: Icon, label, loading, tone = 'default', disabled, className, children, ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled || loading}
      className={clsx(
        'relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-fg-2 transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50 sm:h-9 sm:w-9',
        tone === 'danger' ? 'hover:text-bad-text' : 'hover:text-fg',
        className
      )}
      {...props}
    >
      <Icon className={clsx('h-[18px] w-[18px]', loading && 'animate-spin')} aria-hidden />
      {children}
    </button>
  );
});

async function writeClipboard(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  // Plain-HTTP homelab hosts are not a secure context, so the clipboard API is missing there
  const area = document.createElement('textarea');
  area.value = text;
  const host = document.querySelector('dialog[open]') ?? document.body;
  host.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('Copy is not available');
}

/**
 * Copies a value. In privacy mode a `sensitive` value cannot be copied, because what lands on the
 * clipboard would be exactly what the screen is hiding.
 */
export function CopyButton({ value, label, sensitive, className }: { value: string; label: string; sensitive?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  const { isPrivate } = usePrefs();
  const toast = useToast();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const blocked = sensitive && isPrivate;

  return (
    <IconButton
      icon={copied ? Check : Copy}
      label={blocked ? 'Turn off privacy mode to copy' : copied ? 'Copied' : label}
      disabled={blocked}
      className={clsx(copied && '!text-ok-text', className)}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await writeClipboard(value);
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1800);
        } catch {
          toast.error('The browser did not allow copying. Select the text instead.');
        }
      }}
    />
  );
}
