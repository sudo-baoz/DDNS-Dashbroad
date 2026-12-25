'use client';

import React, { useState } from 'react';
import { ExternalLink, Send, Trash2 } from 'lucide-react';
import { api, useInvalidate } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';
import { Button, IconButton } from '../ui/button';
import { Checkbox, Field, Input, Select, Switch } from '../ui/form';
import { ConfirmDialog } from '../ui/overlay';
import { Panel, textLink } from '../ui/display';
import { useToast } from '../ui/toast';
import { SaveBar, timezones, useDraft } from '../forms/draft';
import { DiscordPreview } from './DiscordPreview';

const EVENTS: [string, string, string][] = [
  ['notifyIpChange', 'Public IP changed', 'A monitored address is different from before'],
  ['notifyDnsSuccess', 'DNS update succeeded', 'A record was written at the provider'],
  ['notifyDnsFailure', 'DNS update failed', 'The provider rejected an update or did not answer'],
  ['notifyConnectionLost', 'Provider connection lost', 'The outage threshold below was reached'],
  ['notifyConnectionRecovered', 'Provider connection recovered', 'Includes how long it was down'],
  ['notifyJobStatus', 'Job paused or resumed', 'Someone changed a job'],
  ['notifyAgentStatus', 'Agent status', 'An agent comes online or reports a new address'],
  ['notifySystemStartup', 'PulseDNS started', 'After a restart or an update'],
];

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <fieldset className="border-t pt-5">
    <legend className="float-left mb-3 w-full text-base font-semibold">{title}</legend>
    <div className="clear-both space-y-4">{children}</div>
  </fieldset>
);

/** Webhook, events and limits, with a preview that follows every edit before it is saved. */
export function DiscordConfig({ settings }: { settings: Record<string, any> }) {
  const { value: v, changed, isDirty, set, reset } = useDraft<Record<string, any>>({
    ...settings,
    avatarUrl: settings.avatarUrl ?? '',
    webhookUrl: '',
    quietHoursStart: settings.quietHoursStart ?? '22:00',
    quietHoursEnd: settings.quietHoursEnd ?? '07:00',
  });
  const [isReplacing, setReplacing] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const invalidate = useInvalidate();
  const toast = useToast();
  const testing = useSubmit();
  const removing = useSubmit();
  const showInput = !settings.isConfigured || isReplacing;
  const webhookUrl = v.webhookUrl.trim();
  const webhookError = webhookUrl && !/^https:\/\/([a-z]+\.)?discord(app)?\.com\/api\/webhooks\//.test(webhookUrl) ? 'Not an authorized Discord endpoint. It starts with https://discord.com/api/webhooks/.' : null;
  const needsWebhook = v.enabled && !settings.isConfigured && !webhookUrl;

  const refresh = () => invalidate('notification-settings', 'deliveries');
  const sendTest = () =>
    testing.submit(async () => {
      try {
        await api('/api/notifications/test', 'POST', webhookUrl ? { webhookUrl } : {});
        toast.success('Discord accepted the test message.');
      } catch (err: any) {
        toast.error(err.message);
      }
      await refresh();
    });
  const save = async () => {
    const { webhookUrl: _raw, ...rest } = changed;
    await api('/api/notifications/settings', 'PATCH', {
      ...rest,
      ...(webhookUrl && { webhookUrl }),
      ...(rest.avatarUrl !== undefined && { avatarUrl: rest.avatarUrl.trim() || null }),
      ...(v.quietHoursEnabled && { quietHoursStart: v.quietHoursStart, quietHoursEnd: v.quietHoursEnd }),
    });
    await refresh();
    reset();
    setReplacing(false);
    toast.success('Discord notification settings saved.');
  };
  const choice = (key: string, label: string, options: [string | number, string][]) => (
    <Field label={label}>
      {(p) => (
        <Select {...p} value={v[key]} onChange={(e) => set({ [key]: typeof options[0][0] === 'number' ? Number(e.target.value) : e.target.value })}>
          {!options.some(([o]) => o === v[key]) && <option value={v[key]}>{v[key]}</option>}
          {options.map(([o, text]) => (
            <option key={o} value={o}>
              {text}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
      <form
        className="min-w-0 space-y-4"
        onSubmit={(e) => e.preventDefault()}
      >
        <Panel
          title="Discord webhook"
          actions={
            <Button size="sm" icon={Send} loading={testing.busy} disabled={(!settings.isConfigured && !webhookUrl) || !!webhookError} onClick={sendTest}>
              Send test message
            </Button>
          }
        >
          <div className="space-y-5">
            <Switch label="Discord notifications" hint="Events are queued and sent while this is on." checked={v.enabled} onChange={(enabled) => set({ enabled })} />
            <Field
              label="Webhook URL"
              error={showInput ? webhookError ?? (needsWebhook ? 'A webhook URL is needed to turn notifications on.' : null) : null}
              hint={
                showInput ? (
                  <>
                    Stored encrypted.{' '}
                    <a href="https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks" target="_blank" rel="noreferrer" className={textLink}>
                      How to create a webhook <ExternalLink className="inline h-3.5 w-3.5" aria-label="(opens in a new tab)" />
                    </a>
                  </>
                ) : (
                  'The secret part is hidden and cannot be read back.'
                )
              }
            >
              {(p) => (
                <div className="flex gap-2">
                  {showInput ? (
                    <Input {...p} type="url" autoComplete="off" spellCheck={false} className="font-mono text-sm" placeholder="https://discord.com/api/webhooks/…" value={v.webhookUrl} onChange={(e) => set({ webhookUrl: e.target.value })} />
                  ) : (
                    <Input {...p} readOnly className="font-mono text-sm" value={settings.webhookUrlMasked ?? ''} />
                  )}
                  {settings.isConfigured && (
                    <Button onClick={() => { setReplacing(!isReplacing); set({ webhookUrl: '' }); }}>{isReplacing ? 'Keep current' : 'Replace'}</Button>
                  )}
                  {settings.isConfigured && !isReplacing && <IconButton icon={Trash2} label="Remove webhook" tone="danger" onClick={() => setRemoving(true)} />}
                </div>
              )}
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Display name">{(p) => <Input {...p} maxLength={32} placeholder="PulseDNS" value={v.botName} onChange={(e) => set({ botName: e.target.value })} />}</Field>
              <Field label="Avatar URL (optional)">{(p) => <Input {...p} type="url" placeholder="https://example.com/avatar.png" value={v.avatarUrl} onChange={(e) => set({ avatarUrl: e.target.value })} />}</Field>
            </div>

            <Group title="Events">
              <div className="grid gap-x-6 sm:grid-cols-2">
                {EVENTS.map(([key, label, hint]) => (
                  <Checkbox key={key} label={label} hint={hint} checked={v[key]} onChange={(e) => set({ [key]: e.target.checked })} />
                ))}
              </div>
            </Group>

            <Group title="Limits">
              <div className="grid gap-4 sm:grid-cols-3">
                {choice('minSeverity', 'Minimum severity', [['INFO', 'All events'], ['WARN', 'Warnings and errors'], ['ERROR', 'Errors only']])}
                {choice('cooldownSeconds', 'Cooldown', [[0, 'None'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes'], [600, '10 minutes'], [1800, '30 minutes']])}
                {choice('errorThreshold', 'Report outage after', [[1, '1 failure'], [2, '2 failures in a row'], [3, '3 failures in a row'], [5, '5 failures in a row']])}
              </div>
              <p className="text-sm text-fg-3">The cooldown applies to repeats of the same event. A message that Discord does not accept is tried up to 5 times with growing pauses.</p>
              <Switch label="Quiet hours" hint="Only errors are sent. Other events are skipped, not sent later." checked={v.quietHoursEnabled} onChange={(quietHoursEnabled) => set({ quietHoursEnabled })} />
              {v.quietHoursEnabled && (
                <div className="grid max-w-xs grid-cols-2 gap-4">
                  <Field label="From">{(p) => <Input {...p} type="time" required value={v.quietHoursStart} onChange={(e) => set({ quietHoursStart: e.target.value })} />}</Field>
                  <Field label="Until">{(p) => <Input {...p} type="time" required value={v.quietHoursEnd} onChange={(e) => set({ quietHoursEnd: e.target.value })} />}</Field>
                </div>
              )}
            </Group>

            <Group title="Digest">
              <Switch label="Periodic digest" hint="A regular summary of updates, failures and address changes." checked={v.periodicSummaryEnabled} onChange={(periodicSummaryEnabled) => set({ periodicSummaryEnabled })} />
              {v.periodicSummaryEnabled && <div className="max-w-xs">{choice('periodicSummarySchedule', 'Digest schedule', [['daily', 'Daily'], ['weekly', 'Weekly']])}</div>}
            </Group>

            <Group title="Message content">
              <Switch label="Include IP addresses" hint={v.includeIpAddresses ? 'Full addresses are sent to Discord.' : 'Only the first half of an address is sent.'} checked={v.includeIpAddresses} onChange={(includeIpAddresses) => set({ includeIpAddresses })} />
              <div className="max-w-xs">
                <Field label="Timezone in messages">
                  {(p) => (
                    <Select {...p} value={v.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                      {timezones(v.timezone).map((tz) => (
                        <option key={tz}>{tz}</option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
            </Group>
          </div>
        </Panel>
        <SaveBar isDirty={isDirty} isInvalid={!!webhookError || needsWebhook} onSave={save} onCancel={() => { reset(); setReplacing(false); }} />
      </form>
      <div className="min-w-0 xl:sticky xl:top-[calc(var(--header-height)+24px)]">
        <DiscordPreview botName={v.botName} avatarUrl={v.avatarUrl} timezone={v.timezone} includeIpAddresses={v.includeIpAddresses} />
      </div>
      <ConfirmDialog
        isOpen={isRemoving}
        onClose={() => setRemoving(false)}
        isLoading={removing.busy}
        isDestructive
        title="Remove the webhook?"
        message="The stored URL is deleted and notifications are turned off. Your other notification settings stay."
        confirmLabel="Remove webhook"
        onConfirm={() =>
          removing.submit(async () => {
            try {
              await api('/api/notifications/settings', 'PATCH', { removeWebhook: true, enabled: false });
              toast.success('Discord webhook removed.');
              setRemoving(false);
              reset();
            } catch (err: any) {
              toast.error(err.message);
            }
            await refresh();
          })
        }
      />
    </div>
  );
}
