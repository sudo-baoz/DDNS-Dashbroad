'use client';

import React, { useId, useRef, useState } from 'react';
import { api, useInvalidate, useZones, type DnsRecord } from '@/lib/queries';
import { addressError, formatTtl } from '@/lib/format';
import { useSubmit } from '@/lib/use-submit';
import { usePrefs } from '../Providers';
import { Button } from '../ui/button';
import { Field, FormError, Input, RadioGroup, Select, Switch } from '../ui/form';
import { Modal } from '../ui/overlay';
import { useToast } from '../ui/toast';

export const TTLS = [1, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 43200, 86400];

function RecordDialogBody({ record, zoneId: preset, isOpen, onClose }: { record?: DnsRecord; zoneId?: string; isOpen: boolean; onClose: () => void }) {
  const zones = useZones();
  const invalidate = useInvalidate();
  const toast = useToast();
  const { mask } = usePrefs();
  const formId = useId();
  const { busy, error, submit, clear } = useSubmit();
  const initial = {
    zoneId: record?.zone.id ?? preset ?? '',
    name: record?.name ?? '',
    type: record?.type ?? ('A' as 'A' | 'AAAA'),
    content: record?.content ?? '',
    proxied: record?.proxied ?? false,
    ttl: record?.ttl ?? 1,
    isManaged: record?.isManaged ?? true,
  };
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const set = (patch: Partial<typeof value>) => {
    setValue((v) => ({ ...v, ...patch }));
    clear();
  };
  const zoneId = value.zoneId || zones.data?.[0]?.id || '';
  const zone = zones.data?.find((z) => z.id === zoneId);
  const invalid = addressError(value.type, value.content);
  const isDirty = JSON.stringify(value) !== JSON.stringify(initial);
  const job = record?.jobs.find((j) => j.enabled);

  const save = () => {
    setTouched(true);
    if (invalid) return;
    submit(async () => {
      if (record) {
        // Only what changed: unchanged DNS fields would cause a needless write at the provider
        const body: Record<string, unknown> = { id: record.id };
        for (const key of ['content', 'proxied', 'ttl', 'isManaged'] as const) if (value[key] !== initial[key]) body[key] = value[key];
        await api('/api/records', 'PATCH', body);
        toast.success(`${record.name} was updated.`);
      } else {
        const data = await api('/api/records', 'POST', { ...value, zoneId, ttl: value.proxied ? 1 : value.ttl });
        toast.success(`${data.record.name} was created.`);
      }
      await invalidate('records', 'zones', 'jobs');
      onClose();
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      dirty={isDirty}
      title={record ? 'Edit DNS record' : 'Create DNS record'}
      description={record ? <span className="break-all font-mono">{mask(record.name)}</span> : 'The record is created at your DNS provider.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" loading={busy} disabled={record ? !isDirty : !zoneId}>
            {record ? 'Save Changes' : 'Create Record'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate={!!record}
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {!record && (
          <>
            <Field label="Domain" hint={zones.data?.length === 0 ? 'No domains yet. Connect Cloudflare first.' : null}>
              {(p) => (
                <Select {...p} required value={zoneId} onChange={(e) => set({ zoneId: e.target.value })}>
                  {zones.data?.map((z) => (
                    <option key={z.id} value={z.id}>
                      {mask(z.name)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Record name" hint={zone && `Use @ for ${mask(zone.name)} itself.`}>
              {(p) => <Input {...p} required spellCheck={false} autoCapitalize="none" placeholder="vpn" className="font-mono" value={value.name} onChange={(e) => set({ name: e.target.value })} />}
            </Field>
            <RadioGroup
              label="Type"
              value={value.type}
              onChange={(type) => set({ type })}
              className="grid-cols-2"
              options={[
                { value: 'A', label: 'A', hint: 'IPv4 address' },
                { value: 'AAAA', label: 'AAAA', hint: 'IPv6 address' },
              ]}
            />
          </>
        )}
        <Field
          label={value.type === 'A' ? 'IPv4 address' : 'IPv6 address'}
          error={touched || (value.content && isDirty && value.content.length > 6) ? invalid : null}
          hint={job && `${job.name} updates this address and will overwrite a manual change on its next run.`}
        >
          {(p) => (
            <Input
              {...p}
              spellCheck={false}
              autoCapitalize="none"
              placeholder={value.type === 'A' ? '198.51.100.1' : '2001:db8::1'}
              className="font-mono"
              value={value.content}
              onChange={(e) => set({ content: e.target.value })}
              onBlur={() => value.content && setTouched(true)}
            />
          )}
        </Field>
        <Switch label="Proxy through Cloudflare" hint="Visitors see Cloudflare addresses instead of yours." checked={value.proxied} onChange={(proxied) => set(proxied ? { proxied, ttl: 1 } : { proxied })} />
        <Field label="TTL" hint={value.proxied ? 'Proxied records always use Auto.' : 'How long resolvers may cache the answer.'}>
          {(p) => (
            <Select {...p} disabled={value.proxied} value={value.ttl} onChange={(e) => set({ ttl: Number(e.target.value) })}>
              {[...new Set([...TTLS, value.ttl])]
                .sort((a, b) => a - b)
                .map((t) => (
                  <option key={t} value={t}>
                    {formatTtl(t)}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Switch label="Managed by PulseDNS" hint="Managed records are compared with the provider and flagged when they go missing." checked={value.isManaged} onChange={(isManaged) => set({ isManaged })} />
        <FormError>{error}</FormError>
      </form>
    </Modal>
  );
}

export function RecordDialog({ state, onClose }: { state: { record?: DnsRecord; zoneId?: string; key: number } | null; onClose: () => void }) {
  const last = useRef(state);
  if (state) last.current = state;
  if (!last.current) return null;
  return <RecordDialogBody key={last.current.key} record={last.current.record} zoneId={last.current.zoneId} isOpen={!!state} onClose={onClose} />;
}
