'use client';

import React, { useEffect, useState } from 'react';
import { LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { Logo } from '@/components/shell/Sidebar';
import { api } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

/** Open the page the visitor wanted, but never another website. */
function enter() {
  const next = new URLSearchParams(window.location.search).get('next') ?? '/';
  const url = URL.canParse(next, window.location.origin) ? new URL(next, window.location.origin) : null;
  window.location.replace(url?.origin === window.location.origin ? url.href : '/');
}

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const { busy, error, submit } = useSubmit();

  // A link on another website opens this page without the SameSite=Strict cookie, although it exists
  useEffect(() => {
    api('/api/settings').then(enter, () => {});
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <form
        className="w-full max-w-sm space-y-5 rounded-lg border bg-surface p-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit(async () => {
            await api('/api/auth/login', 'POST', { password });
            enter();
          });
        }}
      >
        <div className="flex items-center gap-3">
          <Logo className="h-8 w-8" />
          <h1 className="text-lg font-semibold">Sign in to PulseDNS</h1>
        </div>
        <Field label="Password" error={error}>
          {(p) => (
            <Input {...p} type="password" name="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
        </Field>
        <Button type="submit" variant="primary" icon={LogIn} loading={busy} className="w-full">
          Sign in
        </Button>
      </form>
    </main>
  );
}
