'use client';

import React, { useEffect, useState } from 'react';
import { CopyButton } from '../ui/button';
import { Segmented } from '../ui/data';

type Client = 'bash' | 'python' | 'cron' | 'systemd';
const RAW = 'https://raw.githubusercontent.com/sudo-baoz/DDNS-Dashbroad/main/scripts';

function Code({ label, text }: { label: string; text: string }) {
  return (
    <figure className="overflow-hidden rounded border border-line-strong bg-canvas">
      <figcaption className="flex items-center justify-between border-b pl-3 pr-1 text-sm text-fg-2">
        {label}
        <CopyButton value={text} label={`Copy: ${label}`} />
      </figcaption>
      <pre tabIndex={0} aria-label={label} className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        {text}
      </pre>
    </figure>
  );
}

/** Commands for the clients in scripts/. The token stays a placeholder: it belongs in the terminal, not on a screen. */
export function AgentSetup() {
  const [client, setClient] = useState<Client>('bash');
  const [origin, setOrigin] = useState('http://pulsedns.example.com:3000');
  useEffect(() => setOrigin(window.location.origin), []);
  const env = `AGENT_TOKEN="YOUR_AGENT_TOKEN" \\\nPULSEDNS_URL="${origin}" \\\nIP_MODE="dual"`;
  const blocks: Record<Client, [string, string][]> = {
    bash: [
      ['Download the Bash client', `curl -fsSLO ${RAW}/pulsedns-agent.sh\nchmod +x pulsedns-agent.sh`],
      ['Report once', `${env} \\\n./pulsedns-agent.sh`],
    ],
    python: [
      ['Download the Python client', `curl -fsSLO ${RAW}/pulsedns-agent.py`],
      ['Report once', `${env} \\\npython3 pulsedns-agent.py`],
    ],
    cron: [
      ['Crontab entry, every 5 minutes', `*/5 * * * * AGENT_TOKEN="YOUR_AGENT_TOKEN" PULSEDNS_URL="${origin}" IP_MODE="dual" /usr/local/bin/pulsedns-agent.sh`],
    ],
    systemd: [
      ['/etc/pulsedns-agent.env (chmod 600)', `AGENT_TOKEN=YOUR_AGENT_TOKEN\nPULSEDNS_URL=${origin}\nIP_MODE=dual`],
      [
        '/etc/systemd/system/pulsedns-agent.service',
        '[Unit]\nDescription=PulseDNS agent\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nType=oneshot\nEnvironmentFile=/etc/pulsedns-agent.env\nExecStart=/usr/local/bin/pulsedns-agent.sh',
      ],
      ['/etc/systemd/system/pulsedns-agent.timer', '[Unit]\nDescription=Run the PulseDNS agent every 5 minutes\n\n[Timer]\nOnBootSec=1min\nOnUnitActiveSec=5min\n\n[Install]\nWantedBy=timers.target'],
      ['Start the timer', 'systemctl daemon-reload\nsystemctl enable --now pulsedns-agent.timer'],
    ],
  };
  return (
    <div className="space-y-3">
      <Segmented<Client>
        label="Client"
        value={client}
        onChange={setClient}
        options={[
          { value: 'bash', label: 'Bash' },
          { value: 'python', label: 'Python' },
          { value: 'cron', label: 'Cron' },
          { value: 'systemd', label: 'Systemd' },
        ]}
      />
      <p className="text-sm text-fg-2">
        Replace <code className="font-mono">YOUR_AGENT_TOKEN</code> with the token. <code className="font-mono">IP_MODE</code> is <code className="font-mono">ipv4</code>, <code className="font-mono">ipv6</code> or{' '}
        <code className="font-mono">dual</code>.
      </p>
      {blocks[client].map(([label, text]) => (
        <Code key={label} label={label} text={text} />
      ))}
    </div>
  );
}
