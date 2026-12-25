'use client';

import React, { forwardRef, useId, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Search, X } from 'lucide-react';
import clsx from 'clsx';
import { IconButton } from './button';

/** Label, hint and error around one control, wired together for screen readers. */
export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  className?: string;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => React.ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children({ id, 'aria-describedby': hint || error ? noteId : undefined, 'aria-invalid': error ? true : undefined })}
      <div id={noteId} className="text-sm">
        {error ? (
          <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-bad-text">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : (
          hint && <p className="mt-1.5 text-fg-3">{hint}</p>
        )}
      </div>
    </div>
  );
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement>;
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, ...props }, ref) {
  return <input ref={ref} type="text" className={clsx('control', className)} {...props} />;
});
export const Textarea = (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...props} className={clsx('control font-mono text-sm', props.className)} />
);
export const Select = (props: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select {...props} className={clsx('control', props.className)} />
);

/** Free text with suggestions, on the native datalist. */
export function Combobox({ options, ...props }: InputProps & { options: string[] }) {
  const id = useId();
  return (
    <>
      <Input list={id} autoComplete="off" {...props} />
      <datalist id={id}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

export function PasswordInput(props: InputProps) {
  const [isShown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={isShown ? 'text' : 'password'} autoComplete="off" spellCheck={false} className="pr-11 font-mono" />
      <IconButton
        icon={isShown ? EyeOff : Eye}
        label={isShown ? 'Hide value' : 'Show value'}
        onClick={() => setShown(!isShown)}
        className="!absolute right-0 top-1/2 !h-9 !w-10 -translate-y-1/2"
      />
    </div>
  );
}

export function SearchInput({ value, onChange, label, className }: { value: string; onChange: (value: string) => void; label: string; className?: string }) {
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-3" aria-hidden />
      <Input
        type="search"
        role="searchbox"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <IconButton icon={X} label="Clear search" onClick={() => onChange('')} className="!absolute right-0.5 top-1/2 !h-8 !w-8 -translate-y-1/2" />
      )}
    </div>
  );
}

export function Checkbox({ label, hint, className, ...props }: Omit<InputProps, 'type'> & { label: React.ReactNode; hint?: string }) {
  return (
    <label className={clsx('flex items-start gap-3 py-1.5', className)}>
      <input type="checkbox" {...props} className="mt-[3px] h-4 w-4 shrink-0 accent-[rgb(var(--primary))]" />
      <span className="min-w-0">
        <span className="block text-base">{label}</span>
        {hint && <span className="block text-sm text-fg-3">{hint}</span>}
      </span>
    </label>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; hint?: React.ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <span id={id} className="block text-base font-medium">
          {label}
        </span>
        {hint && <span className="block text-sm text-fg-3">{hint}</span>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx(
          "relative h-6 w-11 shrink-0 rounded-full border transition-colors before:absolute before:-inset-2.5 before:content-[''] disabled:opacity-50",
          checked ? 'border-primary bg-primary' : 'border-control bg-hover'
        )}
      >
        <span className={clsx('absolute left-[3px] top-[3px] h-4 w-4 rounded-full transition-transform', checked ? 'translate-x-5 bg-white' : 'bg-fg-2')} />
      </button>
    </div>
  );
}

/** Radio buttons with a description each. */
export function RadioGroup<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; hint?: string; disabled?: boolean }[];
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className={clsx('grid gap-2', className)}>
        {options.map((o) => (
          <label
            key={o.value}
            className={clsx(
              'flex items-start gap-3 rounded border p-3 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary-text',
              value === o.value ? 'border-primary bg-primary/10' : 'border-line-strong hover:bg-hover',
              o.disabled && 'opacity-50'
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
              className="mt-[3px] h-4 w-4 shrink-0 accent-[rgb(var(--primary))] focus-visible:outline-none"
            />
            <span className="min-w-0">
              <span className="block font-medium">{o.label}</span>
              {o.hint && <span className="block text-sm text-fg-2">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Error of a whole form, as answered by the server. */
export function FormError({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div role="alert" className="flex items-start gap-2 rounded border border-bad/40 bg-bad/10 p-3 text-sm text-bad-text">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
