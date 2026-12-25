'use client';

import React, { useState } from 'react';
import { buildDiscordEmbed } from '@/lib/notifications/embed-builder';
import type { NotificationEvent } from '@/lib/notifications/types';
import { Field, Select } from '../ui/form';
import { Panel } from '../ui/display';

type Sample = Omit<NotificationEvent, 'title' | 'timestamp' | 'severity' | 'description'> & Partial<NotificationEvent>;

const SAMPLES: { label: string; event: Sample }[] = [
  { label: 'Public IP changed', event: { type: 'PUBLIC_IP_CHANGED', domain: 'home.example.com', recordType: 'A', previousIp: '203.0.113.10', newIp: '203.0.113.20', detectionSource: 'SERVER_IP (api.ipify.org)' } },
  { label: 'DNS update succeeded', event: { type: 'DNS_UPDATE_SUCCESS', domain: 'nas.example.com', recordType: 'A', previousIp: '203.0.113.10', newIp: '203.0.113.20', latencyMs: 284, jobName: 'Home server' } },
  { label: 'DNS update failed', event: { type: 'DNS_UPDATE_FAILED', severity: 'ERROR', domain: 'vpn.example.com', recordType: 'AAAA', errorCategory: 'Authentication Failure', errorMessage: 'Cloudflare API error: 9109 - Invalid access token provided', attemptCount: 3, jobName: 'Office gateway' } },
  { label: 'Provider connection lost', event: { type: 'PROVIDER_CONNECTION_LOST', severity: 'ERROR', attemptCount: 3, errorMessage: 'ETIMEDOUT: Connection to api.cloudflare.com timed out after 10000ms' } },
  { label: 'Provider connection recovered', event: { type: 'PROVIDER_CONNECTION_RECOVERED', outageDurationSeconds: 522 } },
  { label: 'Job paused', event: { type: 'JOB_STATUS_CHANGED', severity: 'WARN', description: 'DDNS Job "Home server" has been paused / disabled.', jobName: 'Home server', domain: 'home.example.com', metadata: { status: 'PAUSED' } } },
  { label: 'Agent online', event: { type: 'AGENT_STATUS_CHANGED', description: 'Remote agent "home-gateway" reported updated IP.', newIp: '198.51.100.45', metadata: { agentName: 'home-gateway' } } },
  { label: 'PulseDNS started', event: { type: 'SYSTEM_STARTUP' } },
  {
    label: 'Digest',
    event: { type: 'PERIODIC_SUMMARY', description: 'Daily summary of the last 24 hours.', metadata: { managedDomains: 4, activeJobs: 6, successfulUpdates: 142, failedUpdates: 0, ipChanges: 1, providerHealth: '1 of 1 verified' } },
  },
];

/** The same embed the server sends, built by the same function from sample values. Nothing is sent. */
export function DiscordPreview({ botName, avatarUrl, timezone, includeIpAddresses }: { botName: string; avatarUrl: string; timezone: string; includeIpAddresses: boolean }) {
  const [index, setIndex] = useState(0);
  const [brokenAvatar, setBrokenAvatar] = useState('');
  const name = botName.trim() || 'PulseDNS';
  const embed = buildDiscordEmbed(
    { title: '', description: '', severity: 'INFO', timestamp: new Date(), ...SAMPLES[index].event },
    { includeIpAddresses, timezone, botName: name }
  );
  return (
    <Panel title="Message preview" description="Sample values. Nothing is sent to Discord.">
      <Field label="Event">
        {(p) => (
          <Select {...p} value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {SAMPLES.map((s, i) => (
              <option key={s.label} value={i}>
                {s.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {/* Discord's own colors, so the message looks as it will in the channel */}
      <div data-testid="discord-preview" className="mt-4 rounded border bg-white p-4 text-[#313338] dark:bg-[#313338] dark:text-[#dbdee1]">
        <div className="flex gap-3">
          {avatarUrl && brokenAvatar !== avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- any host the user enters; next/image would need an allow list
            <img src={avatarUrl} alt="" onError={() => setBrokenAvatar(avatarUrl)} className="h-10 w-10 shrink-0 rounded-full object-cover" />
          ) : (
            <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#4752c4] font-semibold text-white">
              {name.charAt(0).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5">
              <span className="min-w-0 break-words font-medium text-black dark:text-white">{name}</span>
              <span className="rounded-sm bg-[#4752c4] px-1 text-xs font-medium text-white">APP</span>
            </p>
            <div className="mt-1 max-w-lg rounded border-l-4 bg-[#f2f3f5] p-3 text-sm dark:bg-[#2b2d31]" style={{ borderLeftColor: `#${embed.color.toString(16).padStart(6, '0')}` }}>
              <p className="font-semibold text-black dark:text-white">{embed.title}</p>
              {embed.description && <p className="mt-1">{embed.description}</p>}
              <dl className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-x-4 gap-y-2">
                {embed.fields?.map((f) => (
                  <div key={f.name} className={f.inline ? 'min-w-0' : 'col-span-full min-w-0'}>
                    <dt className="font-semibold text-black dark:text-white">{f.name}</dt>
                    <dd className="break-words">
                      {f.value.startsWith('```') ? (
                        <pre className="mt-1 whitespace-pre-wrap break-words rounded border border-black/10 bg-white p-2 font-mono text-xs dark:border-black/30 dark:bg-[#1e1f22]">{f.value.replace(/```/g, '').trim()}</pre>
                      ) : f.value.startsWith('`') ? (
                        <code className="rounded-sm bg-black/5 px-1 font-mono text-xs dark:bg-[#1e1f22]">{f.value.replace(/`/g, '')}</code>
                      ) : (
                        f.value
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs opacity-80">{embed.footer?.text}</p>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}
