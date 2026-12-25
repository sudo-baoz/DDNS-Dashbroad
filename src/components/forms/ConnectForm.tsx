'use client';

import React, { useId, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { api, useInvalidate, type Provider } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';
import { Button } from '../ui/button';
import { Field, FormError, Input, PasswordInput } from '../ui/form';
import { Modal } from '../ui/overlay';
import { useToast } from '../ui/toast';
import { textLink } from '../ui/display';

/** Verifies a Cloudflare token, stores it, and imports domains and records in the same request. */
export function useConnect(existing?: Provider, onDone?: () => void) {
  const [name, setName] = useState(existing?.name ?? 'My Cloudflare Account');
  const [apiToken, setToken] = useState('');
  const { busy, error, submit, clear } = useSubmit();
  const invalidate = useInvalidate();
  const toast = useToast();
  const formId = useId();

  const form = (
    <form
      id={formId}
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit(async () => {
          const data = await api('/api/providers/cloudflare/verify', 'POST', { apiToken, name });
          toast.success(`Cloudflare connected. Found ${data.zoneCount} domains and ${data.recordCount} records.`);
          setToken('');
          await invalidate('providers', 'zones', 'records');
          onDone?.();
        });
      }}
    >
      <Field label="Account name" hint="Only used to recognize this connection.">
        {(p) => <Input {...p} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field
        label="Cloudflare API token"
        hint={
          <>
            Create it from the “Edit zone DNS” template, with Zone Read and DNS Edit permissions.{' '}
            <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noreferrer" className={textLink}>
              Open Cloudflare tokens <ExternalLink className="inline h-3.5 w-3.5" aria-label="(opens in a new tab)" />
            </a>
          </>
        }
      >
        {(p) => <PasswordInput {...p} required value={apiToken} onChange={(e) => { setToken(e.target.value); clear(); }} placeholder="Paste the token" />}
      </Field>
      <p className="text-sm text-fg-2">The token is encrypted before it is stored and is never sent back to the browser.</p>
      <FormError>{error}</FormError>
    </form>
  );
  const button = (
    <Button type="submit" form={formId} variant="primary" loading={busy}>
      {busy ? 'Checking the token…' : 'Verify and connect'}
    </Button>
  );
  return { form, button, isDirty: !!apiToken };
}

export function ConnectDialog({ isOpen, onClose, existing }: { isOpen: boolean; onClose: () => void; existing?: Provider }) {
  const { form, button, isDirty } = useConnect(existing, onClose);
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      dirty={isDirty}
      title={existing ? 'Replace Cloudflare token' : 'Connect Cloudflare'}
      description={existing ? 'Domains, records and jobs are kept.' : 'PulseDNS uses the token to read your domains and update their records.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {button}
        </>
      }
    >
      {form}
    </Modal>
  );
}
