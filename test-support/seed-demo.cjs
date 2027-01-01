/**
 * Fills an empty, migrated database with demo data for the UI suites and the README images.
 * Usage: DATABASE_URL=file:... node test-support/seed-demo.cjs <demo|empty|outage>
 *
 * Everything is generated from fixed inputs, so two runs give the same screens. Domains and
 * addresses come from the ranges reserved for documentation (RFC 2606, 5737, 3849). Never used
 * by the application: it refuses to run on a database that already holds data.
 */
const crypto = require('node:crypto');
const { createPrismaClient } = require('../scripts/prisma-client.cjs');
const { NOW } = require('./fixed-clock.cjs');

const prisma = createPrismaClient(process.env.DATABASE_URL);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = NOW - 30 * DAY;
const at = (ms) => new Date(ms);

// Deterministic jitter (mulberry32)
let seed = 20261225;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (min, max) => Math.round(min + random() * (max - min));

/** Same format as src/lib/crypto.ts. */
function encrypt(text) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(process.env.ENCRYPTION_KEY, 'hex'), iv);
  const encrypted = cipher.update(text, 'utf8', 'hex') + cipher.final('hex');
  return { encrypted, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') };
}

const PROVIDER = 'demo-cloudflare';
const ZONES = ['example.com', 'example.net', 'example.org'];

// Addresses over time, oldest first; the last entry of each source is the current one
const SOURCES = {
  server4: [[START - DAY, '198.51.100.7'], [NOW - 19 * DAY - 5 * HOUR, '198.51.100.20'], [NOW - 6 * DAY - 3 * HOUR, '192.0.2.44'], [NOW - 9 * HOUR - 12 * MINUTE, '192.0.2.10']],
  server6: [[START - DAY, '2001:db8:4::10'], [NOW - 6 * DAY - 3 * HOUR, '2001:db8::10']],
  branch4: [[START - DAY, '198.51.100.63'], [NOW - 11 * DAY, '198.51.100.20']],
  branch6: [[START - DAY, '2001:db8:20::1']],
  cabin4: [[START - DAY, '203.0.113.9'], [NOW - 14 * DAY, '203.0.113.30']],
};
const AGENTS = [
  { id: 'demo-agent-branch', name: 'branch-office', v4: 'branch4', v6: 'branch6', seenAgo: 2 * MINUTE },
  { id: 'demo-agent-cabin', name: 'cabin-pi', v4: 'cabin4', seenAgo: 3 * HOUR + 8 * MINUTE },
  { id: 'demo-agent-lab', name: 'lab-bench' }, // token created, never reported
];
const JOBS = [
  { name: 'Home server', host: 'home', zone: 0, type: 'A', source: 'server4', minutes: 5, proxied: true },
  { name: 'Home server IPv6', host: 'home', zone: 0, type: 'AAAA', source: 'server6', minutes: 5, proxied: true },
  { name: 'VPN gateway', host: 'vpn', zone: 0, type: 'A', source: 'server4', minutes: 5, ttl: 60 },
  { name: 'Media library', host: 'media', zone: 1, type: 'A', source: 'server4', minutes: 15, proxied: true },
  { name: 'Branch office', host: 'branch', zone: 1, type: 'A', source: 'branch4', minutes: 10, agent: 0, ttl: 300 },
  { name: 'Branch office IPv6', host: 'branch', zone: 1, type: 'AAAA', source: 'branch6', minutes: 10, agent: 0, ttl: 300 },
  { name: 'Cabin camera', host: 'cabin', zone: 2, type: 'A', source: 'cabin4', minutes: 30, agent: 1, ttl: 300 },
  { name: 'Staging site', host: 'staging', zone: 2, type: 'A', source: 'server4', minutes: 60, paused: 4 * DAY, ttl: 300 },
];
const OTHER_RECORDS = [
  { host: 'www', zone: 0, type: 'A', content: '203.0.113.80', proxied: true },
  { host: 'mail', zone: 0, type: 'A', content: '203.0.113.25', ttl: 3600 },
  { host: 'status', zone: 1, type: 'A', content: '203.0.113.81', proxied: true },
  { host: 'docs', zone: 2, type: 'AAAA', content: '2001:db8:80::1', ttl: 300 },
];

// Times when Cloudflare refused requests: only runs that had to write or verify fail
const OUTAGES = [
  { from: NOW - 22 * DAY - 4 * HOUR, to: NOW - 22 * DAY - 2 * HOUR, error: 'Cloudflare API returned invalid response (HTTP 503)' },
  { from: NOW - 5 * DAY - 7 * HOUR, to: NOW - 5 * DAY - 6 * HOUR, error: 'Cloudflare network error: The operation was aborted due to timeout' },
  { from: NOW - 13 * HOUR, to: NOW - 12 * HOUR - 20 * MINUTE, error: '[971] Please wait and consider throttling your request speed' },
];
const CURRENT_OUTAGE = { from: NOW - 50 * MINUTE, to: NOW + DAY, error: 'Cloudflare network error: The operation was aborted due to timeout' };

async function createAll(model, data) {
  for (let i = 0; i < data.length; i += 1000) await prisma[model].createMany({ data: data.slice(i, i + 1000) });
}

async function seedNetwork(isOutage) {
  const outages = isOutage ? [...OUTAGES, CURRENT_OUTAGE] : OUTAGES;
  const token = encrypt(JSON.stringify({ apiToken: 'cf-test-token' })); // only stub-services.cjs accepts it
  await prisma.providerIntegration.create({
    data: {
      id: PROVIDER,
      provider: 'cloudflare',
      name: 'Home lab',
      encryptedCredentials: token.encrypted,
      iv: token.iv,
      tag: token.tag,
      status: isOutage ? 'ERROR' : 'CONNECTED',
      statusMessage: isOutage ? CURRENT_OUTAGE.error : 'Token verified',
      lastVerifiedAt: at(isOutage ? CURRENT_OUTAGE.from : NOW - 4 * MINUTE),
      createdAt: at(START),
    },
  });
  await createAll('dnsZone', ZONES.map((name, i) => ({
    id: `demo-zone-${i + 1}`, providerId: PROVIDER, zoneIdentifier: `zone-${i + 1}`, name, createdAt: at(START), updatedAt: at(NOW - 26 * MINUTE),
  })));
  await createAll('remoteAgent', AGENTS.map((a) => {
    const seen = a.seenAgo ? at(NOW - a.seenAgo) : null;
    const latest = (source) => (source ? SOURCES[source].at(-1)[1] : null);
    return {
      id: a.id,
      name: a.name,
      tokenHash: crypto.createHash('sha256').update(a.id).digest('hex'),
      lastReportedIp: latest(a.v4),
      lastReportedIPv4: latest(a.v4),
      lastReportedIPv4At: a.v4 && seen,
      lastReportedIPv6: latest(a.v6),
      lastReportedIPv6At: a.v6 && seen,
      lastSeenAt: seen,
      createdAt: at(a.seenAgo ? START : NOW - 2 * DAY),
    };
  }));

  const executions = [];
  const history = [];
  const logs = [];
  const deliveries = [];
  const log = (time, action, severity, description, metadata) =>
    logs.push({ action, severity, description, metadata: metadata && JSON.stringify(metadata), createdAt: at(time) });
  const deliver = (time, eventType, severity, title, description, domain, extra) =>
    deliveries.push({
      eventType, severity, title, description, domain, payloadJson: '{}', status: 'SENT', attemptCount: 1,
      responseCode: 204, sentAt: at(time + 2000), nextAttemptAt: at(time), createdAt: at(time), updatedAt: at(time + 2000), ...extra,
    });

  for (const [index, job] of JOBS.entries()) {
    const n = index + 1;
    const recordId = `demo-record-${n}`;
    const jobId = `demo-job-${n}`;
    const name = `${job.host}.${ZONES[job.zone]}`;
    const agent = job.agent === undefined ? null : AGENTS[job.agent];
    const timeline = SOURCES[job.source];
    const interval = job.minutes * MINUTE;
    // An agent's last report also ends the runs it can trigger; the schedule keeps checking its address
    const end = NOW - (job.paused ?? 0) - n * 21_000;
    const runs = [];

    let current = timeline[0][1];
    let changedAt = START;
    let failing = null;
    for (let time = end - Math.floor((end - START) / interval) * interval; time <= end; time += interval) {
      const detected = timeline.findLast(([from]) => from <= time)[1];
      const outage = outages.find((o) => time >= o.from && time < o.to);
      const isChange = detected !== current;
      if (outage && (isChange || outage === CURRENT_OUTAGE || n % 2 === 1)) {
        runs.push({ jobId, detectedIp: 'N/A', previousIp: null, status: 'FAILED', message: outage.error, durationMs: between(1800, 5200), executedAt: at(time) });
        if (!failing) {
          log(time, 'DNS_UPDATE', 'ERROR', `Failed DDNS update for job "${job.name}": ${outage.error}`, { jobId, error: outage.error });
          deliver(time, 'DNS_UPDATE_FAILED', 'ERROR', '❌ DNS Update Failed', `Failed DDNS update for ${name}`, name);
        }
        failing = outage.error;
        continue;
      }
      failing = null;
      const durationMs = isChange ? between(420, 980) : between(60, 240);
      runs.push({
        jobId, detectedIp: detected, previousIp: current, status: isChange ? 'SUCCESS' : 'NO_CHANGE', durationMs, executedAt: at(time),
        message: isChange ? `Successfully updated ${name} from ${current} to ${detected}` : 'IP address unchanged. Update omitted.',
      });
      if (!isChange) continue;
      const source = agent ? 'REMOTE_AGENT' : 'SERVER_IP';
      history.push({ recordId, oldIp: current, newIp: detected, source, changedAt: at(time) });
      log(time, 'DNS_UPDATE', 'SUCCESS', `Updated DNS record ${name} (${job.type}) to ${detected}`, {
        recordId, jobId, jobName: job.name, recordName: name, oldIp: current, newIp: detected, publicIpChanged: true, forced: false, provider: 'cloudflare', durationMs,
      });
      deliver(time, 'PUBLIC_IP_CHANGED', 'INFO', '🌐 Public IP Changed', `Public IP address changed for ${name}`, name);
      deliver(time, 'DNS_UPDATE_SUCCESS', 'SUCCESS', '✅ DNS Update Succeeded', `Cloudflare DNS record updated to ${detected}`, name);
      current = detected;
      changedAt = time;
    }
    executions.push(...runs);

    const createdAt = at(START - DAY + n * 7 * MINUTE);
    const target = {
      id: recordId, providerId: PROVIDER, zoneId: `demo-zone-${job.zone + 1}`, recordIdentifier: `cf-${n}`, name, type: job.type, content: current,
      proxied: !!job.proxied, ttl: job.ttl ?? 1, isManaged: true, lastDetectedIp: current, lastUpdatedAt: at(changedAt), nextReconcileAt: at(NOW + 20 * MINUTE), createdAt,
    };
    await prisma.dnsRecord.create({ data: target });
    await prisma.ddnsJob.create({
      data: {
        id: jobId, name: job.name, recordId, ipVersion: job.type === 'A' ? 'IPv4' : 'IPv6', sourceMode: agent ? 'REMOTE_AGENT' : 'SERVER_IP',
        remoteAgentId: agent?.id, intervalSeconds: job.minutes * 60, enabled: !job.paused, status: failing ? 'FAILED' : 'SUCCESS', lastError: failing,
        lastExecutionAt: at(end), nextExecutionAt: at(end + (failing ? MINUTE : interval)), createdAt,
      },
    });
    log(createdAt.getTime(), 'JOB_CREATE', 'SUCCESS', `Created DDNS update job "${job.name}" for ${name} (${job.type === 'A' ? 'IPv4' : 'IPv6'}, ${job.minutes * 60}s interval).`, { jobId, recordId });
    if (job.paused) log(NOW - job.paused, 'JOB_UPDATE', 'INFO', `Updated DDNS job "${job.name}" settings.`, { jobId });
  }

  await createAll('dnsRecord', OTHER_RECORDS.map((r, i) => ({
    id: `demo-record-${JOBS.length + i + 1}`, providerId: PROVIDER, zoneId: `demo-zone-${r.zone + 1}`, recordIdentifier: `cf-${JOBS.length + i + 1}`,
    name: `${r.host}.${ZONES[r.zone]}`, type: r.type, content: r.content, proxied: !!r.proxied, ttl: r.ttl ?? 1, createdAt: at(START),
  })));

  // The latest reports of the online agent, one per 10 minutes
  for (let i = 0; i < 6; i++) {
    log(NOW - 2 * MINUTE - i * 10 * MINUTE, 'AGENT_REPORT', isOutage ? 'WARN' : 'INFO',
      `Remote agent "branch-office" reported unchanged IP 198.51.100.20 and 2001:db8:20::1. DDNS jobs: 2 triggered, ${isOutage ? 2 : 0} failed.`,
      { agentId: AGENTS[0].id, ipv4: '198.51.100.20', ipv6: '2001:db8:20::1', total: 2, failed: isOutage ? 2 : 0 });
  }
  log(START - DAY, 'PROVIDER_CONNECT', 'SUCCESS', 'Successfully connected Cloudflare account with 3 zones and 12 records.', { providerId: PROVIDER });
  log(NOW - 26 * MINUTE, 'ZONE_SYNC', 'INFO', 'Manual zone sync completed: 3 zones and 12 records synchronized.', { zones: 3, records: 12 });
  log(NOW - 2 * DAY, 'AGENT_TOKEN_CREATE', 'INFO', 'Created remote agent token for "lab-bench".', { agentId: AGENTS[2].id });
  log(NOW - 31 * HOUR, 'DNS_DRIFT', 'WARN',
    'DNS record vpn.example.com (A) was changed outside PulseDNS: provider has 203.0.113.99, expected 192.0.2.44. Restoring.',
    { recordId: 'demo-record-3', jobId: 'demo-job-3', providerIp: '203.0.113.99', expectedIp: '192.0.2.44' });

  // One message Discord refused before the later ones went through
  deliver(NOW - 3 * DAY - 2 * HOUR, 'PERIODIC_SUMMARY', 'INFO', '📊 DDNS Status Summary', 'Daily summary of the last 24 hours.', null, {
    status: 'FAILED', attemptCount: 5, responseCode: 503, sentAt: null, lastError: 'Discord server error (503): Service Unavailable',
  });
  deliver(NOW - 2 * HOUR, 'PERIODIC_SUMMARY', 'INFO', '📊 DDNS Status Summary', 'Daily summary of the last 24 hours.', null);

  const webhook = encrypt(`https://discord.com/api/webhooks/${'0'.repeat(18)}/${'demo-webhook-'.repeat(5)}`);
  await prisma.notificationSetting.create({
    data: {
      id: 'default', enabled: true, encryptedWebhookUrl: webhook.encrypted, webhookIv: webhook.iv, webhookTag: webhook.tag, timezone: 'UTC',
      periodicSummaryEnabled: true, status: 'CONNECTED', statusMessage: 'Webhook verified successfully.', lastTestedAt: at(NOW - 12 * DAY), lastDeliveredAt: at(NOW - 5 * MINUTE),
    },
  });

  await createAll('ddnsExecution', executions);
  await createAll('ipHistory', history);
  await createAll('auditLog', logs);
  await createAll('notificationDelivery', deliveries);
}

async function main() {
  const variant = process.argv[2] ?? 'demo';
  if (!['demo', 'empty', 'outage'].includes(variant)) throw new Error(`Unknown variant "${variant}".`);
  if ((await prisma.providerIntegration.count()) + (await prisma.auditLog.count()) > 0) {
    throw new Error('This database already holds data. Demo data is only written to an empty one.');
  }
  await prisma.applicationSettings.upsert({
    where: { id: 'default' },
    update: { workerHeartbeat: at(NOW - 6000) },
    create: { id: 'default', workerHeartbeat: at(NOW - 6000) },
  });
  if (variant === 'empty') return;
  await seedNetwork(variant === 'outage');
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
