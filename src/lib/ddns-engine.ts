import prisma from './prisma';
import { decryptText } from './crypto';
import { isPublicIp } from './ip-ranges';
import { getProviderAdapter } from './providers/factory';
import { ProviderApiError } from './providers/types';
import {
  detectPublicIPv4,
  detectPublicIPv6,
  isSameIp,
  isValidIPv4,
  isValidIPv6,
  normalizeIp,
} from './ip-detector';
import { ipVersionForRecordType } from './job-config';
import { logAudit } from './audit';
import { missingRecordError } from './provider-sync';
import { notificationService, sanitizeLogMessage } from './notifications';

// Executions touching the same DNS record run one after another. Held on globalThis because Next.js
// bundles instrumentation (scheduler) and API routes separately, giving each its own module state.
const globalForEngine = globalThis as unknown as { recordLocks?: Map<string, Promise<unknown>> };
const recordLocks = (globalForEngine.recordLocks ??= new Map());

async function withRecordLock<T>(recordId: string, run: () => Promise<T>): Promise<T> {
  const previous = recordLocks.get(recordId) ?? Promise.resolve();
  const current = previous.then(run, run);
  recordLocks.set(recordId, current);
  try {
    return await current;
  } finally {
    if (recordLocks.get(recordId) === current) recordLocks.delete(recordId);
  }
}

const RECONCILE_RETRY_MS = 5 * 60 * 1000;

const MAX_RETRY_SECONDS = 60 * 60;

/** Sooner than the regular interval at first, then twice as long after every failure in a row. */
function retryDelayMs(intervalSeconds: number, failureCount: number): number {
  return Math.min(Math.min(intervalSeconds, 60) * 2 ** (failureCount - 1), MAX_RETRY_SECONDS) * 1000;
}

function reconcileIntervalMs(): number {
  const minutes = Number(process.env.DNS_RECONCILE_INTERVAL_MINUTES);
  return (Number.isFinite(minutes) && minutes >= 5 ? minutes : 30) * 60 * 1000;
}

export interface JobExecutionResult {
  jobId: string;
  status: 'SUCCESS' | 'NO_CHANGE' | 'FAILED' | 'WAITING_FOR_IP';
  detectedIp: string;
  previousIp?: string;
  message: string;
  durationMs: number;
}

function classifyErrorCategory(msg: string): string {
  const lower = msg.toLowerCase();
  if (lower.includes('token') || lower.includes('auth') || lower.includes('401') || lower.includes('403')) {
    return 'Authentication Failure';
  }
  if (lower.includes('429') || lower.includes('rate limit')) {
    return 'Rate Limited';
  }
  if (lower.includes('timeout') || lower.includes('abort') || lower.includes('etimedout')) {
    return 'Network Timeout';
  }
  if (lower.includes('permission') || lower.includes('forbidden')) {
    return 'Missing DNS Permissions';
  }
  if (lower.includes('detect') || lower.includes('ipv4') || lower.includes('ipv6')) {
    return 'IP Detection Failure';
  }
  if (lower.includes('not found') || lower.includes('record')) {
    return 'Invalid DNS Record';
  }
  return 'Provider API Error';
}

function isProviderConnectionError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('timeout') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('cloudflare api failure') ||
    lower.includes('network')
  );
}

type ReconcileOutcome =
  | { state: 'in_sync' }
  | { state: 'drift'; content: string }
  | { state: 'missing' | 'unverified'; error: string };

function notifyProviderReachable(provider: string) {
  // Anti-spam only lets this through when an outage was previously recorded
  notificationService.dispatch({
    type: 'PROVIDER_CONNECTION_RECOVERED',
    severity: 'SUCCESS',
    title: '🔄 Cloudflare Connection Recovered',
    description: 'Connection to Cloudflare has been restored.',
    provider,
    timestamp: new Date(),
  }).catch(() => {});
}

function notifyProviderUnreachable(provider: string, errorMsg: string) {
  notificationService.dispatch({
    type: 'PROVIDER_CONNECTION_LOST',
    severity: 'ERROR',
    title: '⚠️ Cloudflare Connection Lost',
    description: 'Cloudflare connection lost or failing.',
    provider,
    errorMessage: sanitizeLogMessage(errorMsg),
    timestamp: new Date(),
  }).catch(() => {});
}

/**
 * Compare the provider's copy of a record with the expected address and persist what was learned.
 * Reads the provider API rather than public DNS, which only shows edge IPs for proxied records.
 */
async function reconcileRecord(
  job: LoadedJob,
  expectedIp: string
): Promise<ReconcileOutcome> {
  const { record } = job;
  const { provider } = record;
  const nextReconcileAt = new Date(Date.now() + reconcileIntervalMs());

  try {
    const remote = await getProviderAdapter(provider.provider).getRecord(
      loadCredentials(provider),
      record.zone.zoneIdentifier,
      record.recordIdentifier
    );
    if (remote.type !== record.type) {
      throw new ProviderApiError(`record type is now ${remote.type}, expected ${record.type}`, 404);
    }

    const inSync = isSameIp(remote.content, expectedIp);
    await prisma.$transaction([
      prisma.dnsRecord.update({
        where: { id: record.id },
        data: {
          content: inSync ? record.content : remote.content,
          proxied: remote.proxied ?? record.proxied,
          ttl: remote.ttl ?? record.ttl,
          nextReconcileAt,
          reconcileError: null,
        },
      }),
      prisma.providerIntegration.update({
        where: { id: provider.id },
        data: { lastVerifiedAt: new Date() },
      }),
    ]);
    notifyProviderReachable(provider.provider);
    if (inSync) return { state: 'in_sync' };

    await logAudit({
      action: 'DNS_DRIFT',
      severity: 'WARN',
      description: `DNS record ${record.name} (${record.type}) was changed outside PulseDNS: provider has ${remote.content}, expected ${expectedIp}. Restoring.`,
      metadata: { recordId: record.id, jobId: job.id, providerIp: remote.content, expectedIp },
    });
    return { state: 'drift', content: remote.content };
  } catch (err: any) {
    const reason = sanitizeLogMessage(err.message || 'unknown provider error');

    if (err instanceof ProviderApiError && err.status === 404) {
      const error = missingRecordError(record, reason);
      await prisma.dnsRecord.update({
        where: { id: record.id },
        data: { nextReconcileAt, reconcileError: error },
      });
      // A sync may have marked the record already, but it does not alert
      if (!record.reconcileError || job.status !== 'FAILED') {
        await logAudit({
          action: 'DNS_DRIFT',
          severity: 'ERROR',
          description: error,
          metadata: { recordId: record.id, jobId: job.id },
        });
        notifyUpdateFailed(job, error);
      }
      return { state: 'missing', error };
    }

    await prisma.dnsRecord.update({
      where: { id: record.id },
      data: { nextReconcileAt: new Date(Date.now() + RECONCILE_RETRY_MS) },
    });
    if (isProviderConnectionError(reason)) notifyProviderUnreachable(provider.provider, reason);
    return { state: 'unverified', error: `Could not verify the record at the provider: ${reason}` };
  }
}

function notifyUpdateFailed(job: LoadedJob, errorMsg: string) {
  notificationService.dispatch({
    type: 'DNS_UPDATE_FAILED',
    severity: 'ERROR',
    title: '❌ DNS Update Failed',
    description: `Failed DDNS update for ${job.record.name}`,
    domain: job.record.name,
    recordId: job.recordId,
    jobId: job.id,
    jobName: job.name,
    recordType: job.record.type,
    errorMessage: sanitizeLogMessage(errorMsg),
    errorCategory: classifyErrorCategory(errorMsg),
    timestamp: new Date(),
  }).catch(() => {});
}

function loadCredentials(provider: LoadedJob['record']['provider']): Record<string, any> {
  return JSON.parse(decryptText(provider.encryptedCredentials, provider.iv, provider.tag));
}

function loadJob(jobId: string) {
  return prisma.ddnsJob.findUnique({
    where: { id: jobId },
    include: { record: { include: { zone: true, provider: true } }, remoteAgent: true },
  });
}

type LoadedJob = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

/** Current public IP for the job's own IP family, or null when its agent has not reported one yet. */
async function resolveDesiredIp(job: LoadedJob): Promise<string | null> {
  if (job.sourceMode === 'REMOTE_AGENT') {
    if (!job.remoteAgent) {
      throw new Error('The remote agent bound to this job no longer exists. Edit the job to select another.');
    }
    return job.ipVersion === 'IPv6' ? job.remoteAgent.lastReportedIPv6 : job.remoteAgent.lastReportedIPv4;
  }

  const settings = await prisma.applicationSettings.findUnique({ where: { id: 'default' } });
  const isV6 = job.ipVersion === 'IPv6';
  const configuredUrls = isV6 ? settings?.ipv6SourceUrls : settings?.ipv4SourceUrls;
  const urls = configuredUrls ? configuredUrls.split(',').map((s) => s.trim()) : undefined;
  const timeoutMs = (settings?.requestTimeoutSec || 5) * 1000;
  const result = isV6
    ? await detectPublicIPv6(urls, timeoutMs)
    : await detectPublicIPv4(urls, timeoutMs);
  if (!result.ip) {
    throw new Error(
      `${job.ipVersion} detection failed: ${result.error || `No ${job.ipVersion} address returned`}`
    );
  }
  return result.ip;
}

/**
 * Execute a single DDNS job.
 * Handles concurrency, IP detection, DNS record comparison, reconciliation, safe API update, and history logging.
 */
export async function executeDDNSJob(
  jobId: string,
  options: { force?: boolean } = {}
): Promise<JobExecutionResult> {
  const target = await prisma.ddnsJob.findUnique({ where: { id: jobId }, select: { recordId: true } });
  if (!target) {
    return {
      jobId,
      status: 'FAILED',
      detectedIp: '',
      message: `DDNS Job ${jobId} not found.`,
      durationMs: 0,
    };
  }
  return withRecordLock(target.recordId, () => runJob(jobId, options));
}

async function runJob(jobId: string, options: { force?: boolean }): Promise<JobExecutionResult> {
  const startTime = Date.now();
  let job: LoadedJob | null = null;
  let providerCallFailed = false;

  try {
    job = await loadJob(jobId);

    if (!job) {
      throw new Error(`DDNS Job ${jobId} not found.`);
    }

    if (!job.enabled && !options.force) {
      return {
        jobId,
        status: 'NO_CHANGE',
        detectedIp: '',
        message: 'Job is disabled.',
        durationMs: Date.now() - startTime,
      };
    }

    // Jobs saved before validation existed may pair a record with the wrong family
    if (ipVersionForRecordType(job.record.type) !== job.ipVersion) {
      throw new Error(
        `Job is misconfigured: a ${job.record.type} record cannot use ${job.ipVersion}. Edit the job to fix it.`
      );
    }

    // 1. Determine desired IP address
    const desiredIp = await resolveDesiredIp(job);
    if (!desiredIp) {
      const message = `Waiting for remote agent "${job.remoteAgent?.name}" to report an ${job.ipVersion} address.`;
      await prisma.ddnsJob.update({
        where: { id: job.id },
        data: {
          status: 'WAITING_FOR_IP',
          failureCount: 0,
          lastExecutionAt: new Date(),
          nextExecutionAt: new Date(Date.now() + job.intervalSeconds * 1000),
          lastError: message,
        },
      });
      return {
        jobId,
        status: 'WAITING_FOR_IP',
        detectedIp: '',
        message,
        durationMs: Date.now() - startTime,
      };
    }

    // 2. Validate IP address matches job family
    const isValid = job.ipVersion === 'IPv6' ? isValidIPv6(desiredIp) : isValidIPv4(desiredIp);
    if (!isValid) {
      throw new Error(`Detected IP "${desiredIp}" is not a valid ${job.ipVersion} address.`);
    }
    // Earlier releases stored private addresses reported by agents
    if (!isPublicIp(desiredIp)) {
      throw new Error(`"${desiredIp}" is not a public address, so it was not written to DNS.`);
    }

    const { record } = job;
    const { provider } = record;
    const detectedIp = normalizeIp(desiredIp);
    const detectionSource = job.sourceMode;
    let currentContent = record.content;

    // 3. Identical to our copy: skip the write, and periodically check that the provider agrees
    if (isSameIp(currentContent, detectedIp) && !options.force) {
      const isReconcileDue = !record.nextReconcileAt || record.nextReconcileAt.getTime() <= Date.now();
      const outcome =
        record.isManaged && isReconcileDue ? await reconcileRecord(job, detectedIp) : null;

      if (outcome?.state === 'drift') {
        currentContent = outcome.content;
      } else {
        const missingError =
          outcome?.state === 'missing' ? outcome.error : outcome?.state === 'in_sync' ? null : record.reconcileError;
        const recordError = record.isManaged ? missingError : null;
        const status = recordError ? 'FAILED' : 'NO_CHANGE';
        const lastError = recordError ?? (outcome?.state === 'unverified' ? outcome.error : null);
        const message =
          lastError ?? `Current IP matches DNS record (${detectedIp}). No API update required.`;
        const durationMs = Date.now() - startTime;

        await prisma.$transaction([
          prisma.ddnsJob.update({
            where: { id: job.id },
            data: {
              status: recordError ? 'FAILED' : 'SUCCESS',
              failureCount: 0,
              lastExecutionAt: new Date(),
              nextExecutionAt: new Date(Date.now() + job.intervalSeconds * 1000),
              lastError,
            },
          }),
          prisma.ddnsExecution.create({
            data: {
              jobId: job.id,
              detectedIp,
              previousIp: currentContent,
              status,
              message,
              durationMs,
            },
          }),
          prisma.dnsRecord.update({
            where: { id: record.id },
            data: { lastDetectedIp: detectedIp },
          }),
        ]);

        return {
          jobId: job.id,
          status,
          detectedIp,
          previousIp: currentContent,
          message: lastError ?? 'IP address unchanged. Update omitted.',
          durationMs,
        };
      }
    }

    // 4. Write to the provider. Only the address is sent, so TTL and proxy settings stay as they are there.
    // The public IP changed only if it differs from the last one detected; otherwise this write is
    // a forced refresh or a drift repair.
    const previousPublicIp = record.lastDetectedIp ?? record.content;
    const isPublicIpChanged = !isSameIp(previousPublicIp, detectedIp);
    const isContentChanged = !isSameIp(currentContent, detectedIp);

    const credentials = loadCredentials(provider);
    const adapter = getProviderAdapter(provider.provider);
    const updatedRecord = await adapter
      .updateRecord(credentials, record.zone.zoneIdentifier, record.recordIdentifier, {
        content: detectedIp,
      })
      .catch((err) => {
        providerCallFailed = true;
        throw err;
      });

    const durationMs = Date.now() - startTime;
    const now = new Date();
    const message = isContentChanged
      ? `Successfully updated ${record.name} from ${currentContent} to ${detectedIp}`
      : `Force update re-applied ${detectedIp} to ${record.name}. IP address unchanged.`;

    // 5. Persist success state and execution log, plus IP history when the public IP really changed
    await prisma.$transaction([
      prisma.ddnsJob.update({
        where: { id: job.id },
        data: {
          status: 'SUCCESS',
          failureCount: 0,
          lastExecutionAt: now,
          nextExecutionAt: new Date(now.getTime() + job.intervalSeconds * 1000),
          lastError: null,
        },
      }),
      prisma.dnsRecord.update({
        where: { id: record.id },
        data: {
          content: updatedRecord.content,
          proxied: updatedRecord.proxied ?? record.proxied,
          ttl: updatedRecord.ttl ?? record.ttl,
          lastDetectedIp: detectedIp,
          lastUpdatedAt: now,
          nextReconcileAt: new Date(now.getTime() + reconcileIntervalMs()),
          reconcileError: null,
        },
      }),
      prisma.providerIntegration.update({
        where: { id: provider.id },
        data: { lastVerifiedAt: now },
      }),
      prisma.ddnsExecution.create({
        data: {
          jobId: job.id,
          detectedIp,
          previousIp: currentContent,
          status: 'SUCCESS',
          message,
          durationMs,
        },
      }),
      ...(isPublicIpChanged
        ? [
            prisma.ipHistory.create({
              data: {
                recordId: record.id,
                oldIp: previousPublicIp,
                newIp: detectedIp,
                source: detectionSource,
              },
            }),
          ]
        : []),
    ]);

    // Record structured audit log
    await logAudit({
      action: 'DNS_UPDATE',
      severity: 'SUCCESS',
      description: isContentChanged
        ? `Updated DNS record ${record.name} (${record.type}) to ${detectedIp}`
        : `Force update re-applied ${detectedIp} to DNS record ${record.name} (${record.type}); IP unchanged`,
      metadata: {
        jobName: job.name,
        recordName: record.name,
        oldIp: currentContent,
        newIp: detectedIp,
        publicIpChanged: isPublicIpChanged,
        forced: !!options.force,
        provider: provider.provider,
        durationMs,
      },
    });

    // Sent once per change, after the write: retries of a failing update must not repeat it
    if (isPublicIpChanged) {
      notificationService.dispatch({
        type: 'PUBLIC_IP_CHANGED',
        severity: 'INFO',
        title: '🌐 Public IP Changed',
        description: `Public IP address changed for ${record.name}`,
        domain: record.name,
        recordId: record.id,
        jobId: job.id,
        jobName: job.name,
        recordType: record.type,
        previousIp: previousPublicIp,
        newIp: detectedIp,
        detectionSource,
        timestamp: now,
      }).catch(() => {});
    }

    notificationService.dispatch({
      type: 'DNS_UPDATE_SUCCESS',
      severity: 'SUCCESS',
      title: '✅ DNS Update Succeeded',
      description: `Cloudflare DNS record updated to ${detectedIp}`,
      domain: record.name,
      recordId: record.id,
      jobId: job.id,
      jobName: job.name,
      recordType: record.type,
      previousIp: currentContent,
      newIp: detectedIp,
      provider: provider.provider,
      latencyMs: durationMs,
      timestamp: now,
    }).catch(() => {});

    notifyProviderReachable(provider.provider);

    return {
      jobId: job.id,
      status: 'SUCCESS',
      detectedIp,
      previousIp: currentContent,
      message: isContentChanged ? `Updated DNS record to ${detectedIp}` : message,
      durationMs,
    };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    const errorMsg = err.message || 'Unknown error occurred during DDNS update';

    // Persist failure state
    try {
      if (job) {
        const failureCount = job.failureCount + 1;
        const nextRetry = new Date(Date.now() + retryDelayMs(job.intervalSeconds, failureCount));

        await prisma.$transaction([
          prisma.ddnsJob.update({
            where: { id: job.id },
            data: {
              status: 'FAILED',
              failureCount,
              lastExecutionAt: new Date(),
              nextExecutionAt: nextRetry,
              lastError: errorMsg,
            },
          }),
          prisma.ddnsExecution.create({
            data: {
              jobId: job.id,
              detectedIp: 'N/A',
              status: 'FAILED',
              message: errorMsg,
              durationMs,
            },
          }),
        ]);

        // Reported when the job starts to fail; every retry is still listed as an execution
        if (job.status !== 'FAILED') {
          await logAudit({
            action: 'DNS_UPDATE',
            severity: 'ERROR',
            description: `Failed DDNS update for job "${job.name}": ${errorMsg}`,
            metadata: {
              jobId: job.id,
              error: errorMsg,
            },
          });

          notifyUpdateFailed(job, errorMsg);
        }

        // Only a failed provider call says anything about the provider; IP detection can time out too
        if (providerCallFailed && isProviderConnectionError(errorMsg)) {
          notifyProviderUnreachable(job.record.provider.provider, errorMsg);
        }
      }
    } catch (saveErr) {
      console.error('Failed to log job failure:', saveErr);
    }

    return {
      jobId,
      status: 'FAILED',
      detectedIp: '',
      message: errorMsg,
      durationMs,
    };
  }
}

let isDuePassRunning = false;

/**
 * Execute all enabled DDNS jobs that are due for execution.
 */
export async function runDueDDNSJobs(): Promise<JobExecutionResult[]> {
  // A slow pass can outlast the scheduler tick; the next tick must not start the same jobs again
  if (isDuePassRunning) return [];
  isDuePassRunning = true;
  try {
    return await runDuePass();
  } finally {
    isDuePassRunning = false;
  }
}

async function runDuePass(): Promise<JobExecutionResult[]> {
  const now = new Date();

  // Find enabled jobs whose nextExecutionAt is null or in the past
  const dueJobs = await prisma.ddnsJob.findMany({
    where: {
      enabled: true,
      OR: [
        { nextExecutionAt: null },
        { nextExecutionAt: { lte: now } },
      ],
    },
    select: { id: true },
  });

  const results: JobExecutionResult[] = [];
  for (const job of dueJobs) {
    const res = await executeDDNSJob(job.id);
    results.push(res);
  }

  return results;
}
