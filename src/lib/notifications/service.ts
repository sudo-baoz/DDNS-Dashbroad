import prisma from '../prisma';
import { encryptText, decryptText } from '../crypto';
import {
  NotificationEvent,
  DiscordWebhookPayload,
  DeliveryResult,
} from './types';
import { validateDiscordWebhookUrl, maskWebhookUrl, sanitizeLogMessage } from './ssrf';
import { buildDiscordEmbed, buildTestWebhookPayload, buildWebhookPayload } from './embed-builder';
import { evaluateAntiSpam, eventSubject, isProviderDown } from './anti-spam';
import { enqueueNotification } from './queue';
import { discordClient } from './discord-client';

const HOUR_MS = 60 * 60 * 1000;

function digestWindow(schedule: string) {
  return schedule === 'weekly'
    ? { ms: 7 * 24 * HOUR_MS, label: '7d', description: 'Weekly summary of the last 7 days.' }
    : { ms: 24 * HOUR_MS, label: '24h', description: 'Daily summary of the last 24 hours.' };
}

export class NotificationService {
  /**
   * Get or create notification settings singleton.
   */
  async getSettings() {
    let settings = await prisma.notificationSetting.findUnique({
      where: { id: 'default' },
    });

    if (!settings) {
      // Upsert: several first events can get here at the same time
      settings = await prisma.notificationSetting.upsert({
        where: { id: 'default' },
        update: {},
        create: {
          id: 'default',
          enabled: false,
          provider: 'discord',
          botName: 'PulseDNS',
          timezone: 'Asia/Ho_Chi_Minh',
          minSeverity: 'INFO',
          cooldownSeconds: 60,
          errorThreshold: 1,
          includeIpAddresses: true,
          status: 'NOT_CONFIGURED',
        },
      });
    }

    let decryptedWebhookUrl: string | null = null;
    let maskedWebhookUrl = '';

    if (settings.encryptedWebhookUrl && settings.webhookIv && settings.webhookTag) {
      try {
        decryptedWebhookUrl = decryptText(
          settings.encryptedWebhookUrl,
          settings.webhookIv,
          settings.webhookTag
        );
        maskedWebhookUrl = maskWebhookUrl(decryptedWebhookUrl);
      } catch (err) {
        console.error('[NotificationService] Failed to decrypt stored webhook URL:', err);
      }
    }

    return {
      settings,
      decryptedWebhookUrl,
      maskedWebhookUrl,
      isConfigured: Boolean(decryptedWebhookUrl),
    };
  }

  /**
   * Update notification settings.
   */
  async updateSettings(data: {
    enabled?: boolean;
    webhookUrl?: string | null;
    removeWebhook?: boolean;
    botName?: string;
    avatarUrl?: string | null;
    minSeverity?: string;
    cooldownSeconds?: number;
    errorThreshold?: number;
    includeIpAddresses?: boolean;
    timezone?: string;
    quietHoursEnabled?: boolean;
    quietHoursStart?: string | null;
    quietHoursEnd?: string | null;
    periodicSummaryEnabled?: boolean;
    periodicSummarySchedule?: string;
    notifyIpChange?: boolean;
    notifyDnsSuccess?: boolean;
    notifyDnsFailure?: boolean;
    notifyConnectionLost?: boolean;
    notifyConnectionRecovered?: boolean;
    notifyJobStatus?: boolean;
    notifyAgentStatus?: boolean;
    notifySystemStartup?: boolean;
  }) {
    const updatePayload: Record<string, any> = {};

    if (data.removeWebhook) {
      updatePayload.encryptedWebhookUrl = null;
      updatePayload.webhookIv = null;
      updatePayload.webhookTag = null;
      updatePayload.status = 'NOT_CONFIGURED';
      updatePayload.statusMessage = 'Webhook URL has been removed.';
    } else if (data.webhookUrl) {
      const validation = validateDiscordWebhookUrl(data.webhookUrl);
      if (!validation.valid || !validation.sanitizedUrl) {
        throw new Error(validation.reason || 'Invalid Discord Webhook URL.');
      }

      const encrypted = encryptText(validation.sanitizedUrl);
      updatePayload.encryptedWebhookUrl = encrypted.encrypted;
      updatePayload.webhookIv = encrypted.iv;
      updatePayload.webhookTag = encrypted.tag;
      updatePayload.status = 'CONNECTED';
      updatePayload.statusMessage = 'Webhook URL configured.';
    }

    const simpleFields = [
      'enabled',
      'botName',
      'avatarUrl',
      'minSeverity',
      'cooldownSeconds',
      'errorThreshold',
      'includeIpAddresses',
      'timezone',
      'quietHoursEnabled',
      'quietHoursStart',
      'quietHoursEnd',
      'periodicSummaryEnabled',
      'periodicSummarySchedule',
      'notifyIpChange',
      'notifyDnsSuccess',
      'notifyDnsFailure',
      'notifyConnectionLost',
      'notifyConnectionRecovered',
      'notifyJobStatus',
      'notifyAgentStatus',
      'notifySystemStartup',
    ] as const;

    for (const field of simpleFields) {
      if (data[field] !== undefined) {
        updatePayload[field] = data[field];
      }
    }

    const updated = await prisma.notificationSetting.upsert({
      where: { id: 'default' },
      update: updatePayload,
      create: {
        id: 'default',
        ...updatePayload,
      },
    });

    return updated;
  }

  /**
   * Dispatch an event to the notification subsystem.
   * This evaluates anti-spam, builds embeds, and enqueues to the persistent outbox.
   * NEVER throws or blocks caller execution.
   * Resolves true only once the event is stored in the outbox; that is not yet delivery to Discord.
   */
  async dispatch(event: NotificationEvent): Promise<boolean> {
    try {
      const { settings, isConfigured } = await this.getSettings();

      // Evaluate anti-spam rules. Runs when notifications are off too, to keep track of outages
      const decision = await evaluateAntiSpam(event, {
        enabled: settings.enabled && isConfigured,
        minSeverity: settings.minSeverity,
        cooldownSeconds: settings.cooldownSeconds,
        errorThreshold: settings.errorThreshold,
        quietHoursEnabled: settings.quietHoursEnabled,
        quietHoursStart: settings.quietHoursStart,
        quietHoursEnd: settings.quietHoursEnd,
        timezone: settings.timezone,
        notifyIpChange: settings.notifyIpChange,
        notifyDnsSuccess: settings.notifyDnsSuccess,
        notifyDnsFailure: settings.notifyDnsFailure,
        notifyConnectionLost: settings.notifyConnectionLost,
        notifyConnectionRecovered: settings.notifyConnectionRecovered,
        notifyJobStatus: settings.notifyJobStatus,
        notifyAgentStatus: settings.notifyAgentStatus,
        notifySystemStartup: settings.notifySystemStartup,
      });

      if (!decision.shouldSend) {
        return false;
      }

      if (decision.outageDurationSeconds !== undefined) {
        event.outageDurationSeconds = decision.outageDurationSeconds;
      }

      // Build structured Discord embed
      const embed = buildDiscordEmbed(event, {
        includeIpAddresses: settings.includeIpAddresses,
        timezone: settings.timezone,
        botName: settings.botName,
        avatarUrl: settings.avatarUrl || undefined,
      });

      const payload = buildWebhookPayload([embed], {
        botName: settings.botName,
        avatarUrl: settings.avatarUrl || undefined,
      });

      // Enqueue to persistent SQLite outbox
      await enqueueNotification({
        eventType: event.type,
        severity: event.severity,
        title: embed.title,
        description: embed.description || event.description,
        domain: event.domain,
        subject: eventSubject(event),
        payload,
        idempotencyKey: event.idempotencyKey,
      });

      return true;
    } catch (err) {
      console.error('[NotificationService] Error dispatching notification event:', err);
      return false;
    }
  }

  /**
   * Test webhook connectivity.
   */
  async testWebhook(customUrl?: string): Promise<DeliveryResult> {
    let webhookUrl: string | null = null;
    const { settings, decryptedWebhookUrl } = await this.getSettings();

    if (customUrl) {
      const validation = validateDiscordWebhookUrl(customUrl);
      if (!validation.valid || !validation.sanitizedUrl) {
        return {
          success: false,
          error: validation.reason || 'Invalid Discord Webhook URL.',
          isPermanentFailure: true,
        };
      }
      webhookUrl = validation.sanitizedUrl;
    } else {
      webhookUrl = decryptedWebhookUrl;
    }

    if (!webhookUrl) {
      return {
        success: false,
        error: 'No Discord Webhook URL is configured.',
        isPermanentFailure: true,
      };
    }

    const payload = buildTestWebhookPayload({
      botName: settings.botName,
      avatarUrl: settings.avatarUrl || undefined,
      timezone: settings.timezone,
    });

    const result = await discordClient.send(webhookUrl, payload, { wait: true, timeoutMs: 10000 });

    // Update settings status
    let status = 'CONNECTED';
    let statusMessage = 'Webhook verified successfully.';

    if (!result.success) {
      if (result.statusCode === 429) {
        status = 'RATE_LIMITED';
        statusMessage = result.error || 'Discord rate limit active.';
      } else if (result.isPermanentFailure) {
        status = 'INVALID_WEBHOOK';
        statusMessage = result.error || 'Invalid or revoked webhook token.';
      } else {
        status = 'DELIVERY_FAILED';
        statusMessage = result.error || 'Failed to deliver test message to Discord.';
      }
    }

    await prisma.notificationSetting.upsert({
      where: { id: 'default' },
      update: {
        status,
        statusMessage: sanitizeLogMessage(statusMessage),
        lastTestedAt: new Date(),
      },
      create: {
        id: 'default',
        status,
        statusMessage: sanitizeLogMessage(statusMessage),
        lastTestedAt: new Date(),
      },
    });

    return result;
  }

  /**
   * Enqueue the periodic digest when one is due.
   *
   * Each digest covers exactly [end - window, end), and the next window starts where the previous
   * one ended, so nothing is counted twice. `lastSummaryAt` stores the end of the last window that
   * reached the outbox. It is left alone when enqueueing fails, so the next check tries again, and
   * the window end doubles as idempotency key, so overlapping checks or a restart cannot enqueue it twice.
   */
  async generatePeriodicDigest(now: Date = new Date()): Promise<boolean> {
    try {
      const { settings } = await this.getSettings();
      if (!settings.enabled || !settings.periodicSummaryEnabled) {
        return false;
      }

      const window = digestWindow(settings.periodicSummarySchedule);
      const last = settings.lastSummaryAt?.getTime();
      const elapsedWindows = last === undefined ? 0 : Math.floor((now.getTime() - last) / window.ms);
      if (last !== undefined && elapsedWindows < 1) return false;

      // The first digest ends on the quarter hour so that concurrent first runs agree on the key
      const quarterHour = HOUR_MS / 4;
      const end = new Date(
        last === undefined
          ? Math.floor(now.getTime() / quarterHour) * quarterHour
          : last + elapsedWindows * window.ms
      );
      const start = new Date(end.getTime() - window.ms);
      const executedAt = { gte: start, lt: end };

      const [managedDomains, activeJobs, successfulUpdates, failedUpdates, ipChanges, providers] =
        await Promise.all([
          prisma.dnsZone.count(),
          prisma.ddnsJob.count({ where: { enabled: true } }),
          prisma.ddnsExecution.count({ where: { executedAt, status: 'SUCCESS' } }),
          prisma.ddnsExecution.count({ where: { executedAt, status: 'FAILED' } }),
          prisma.ipHistory.count({ where: { changedAt: executedAt } }),
          prisma.providerIntegration.findMany({
            select: { provider: true, status: true, lastVerifiedAt: true },
          }),
        ]);

      // A saved integration proves nothing: count it as verified only after a successful API call
      // within the window and with no outage open
      const verified = await Promise.all(
        providers.map(
          async (p) =>
            p.status === 'CONNECTED' &&
            p.lastVerifiedAt !== null &&
            p.lastVerifiedAt >= start &&
            !(await isProviderDown(p.provider))
        )
      );
      const verifiedCount = verified.filter(Boolean).length;
      const providerHealth =
        providers.length > 0 ? `${verifiedCount} of ${providers.length} verified` : 'None configured';

      const enqueued = await this.dispatch({
        type: 'PERIODIC_SUMMARY',
        severity: 'INFO',
        title: '📊 PulseDNS Status Digest',
        description: window.description,
        metadata: {
          managedDomains,
          activeJobs,
          successfulUpdates,
          failedUpdates,
          ipChanges,
          providerHealth,
          periodLabel: window.label,
        },
        timestamp: end,
        idempotencyKey: `digest:${settings.periodicSummarySchedule}:${end.toISOString()}`,
      });
      if (!enqueued) return false;

      await prisma.notificationSetting.update({
        where: { id: 'default' },
        data: { lastSummaryAt: end },
      });

      return true;
    } catch (err) {
      console.error('[NotificationService] Error generating status digest:', err);
      return false;
    }
  }
}

export const notificationService = new NotificationService();
