import { NextRequest, NextResponse } from 'next/server';
import { notificationService, maskWebhookUrl } from '@/lib/notifications';
import { z } from 'zod';
import { logAudit } from '@/lib/audit';
import { isTimezone } from '@/lib/format';

const flag = z.boolean('On/off settings must be true or false.').optional();
const time = z.string('Quiet hours must be HH:MM.').regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Quiet hours must be HH:MM.').nullish();

const settingsSchema = z.object(
  {
    enabled: flag,
    webhookUrl: z.string('The webhook URL must be text.').nullish(),
    removeWebhook: flag,
    botName: z.string('Bot name must be text.').trim().min(1, 'Bot name is required.').max(80, 'Bot name cannot be longer than 80 characters.').optional(),
    avatarUrl: z.url({ protocol: /^https?$/, error: 'Avatar URL must be a web address.' }).max(2048, 'Avatar URL is too long.').nullish(),
    minSeverity: z.enum(['INFO', 'WARN', 'ERROR'], 'Minimum severity must be INFO, WARN or ERROR.').optional(),
    cooldownSeconds: z.number('Cooldown must be 0 to 86400 seconds.').int('Cooldown must be a whole number of seconds.').min(0, 'Cooldown must be 0 to 86400 seconds.').max(86400, 'Cooldown must be 0 to 86400 seconds.').optional(),
    errorThreshold: z.number('Error threshold must be 1 to 100.').int('Error threshold must be a whole number.').min(1, 'Error threshold must be 1 to 100.').max(100, 'Error threshold must be 1 to 100.').optional(),
    includeIpAddresses: flag,
    timezone: z.string('Unknown timezone.').refine(isTimezone, 'Unknown timezone.').optional(),
    quietHoursEnabled: flag,
    quietHoursStart: time,
    quietHoursEnd: time,
    periodicSummaryEnabled: flag,
    periodicSummarySchedule: z.enum(['daily', 'weekly'], 'The digest schedule must be daily or weekly.').optional(),
    notifyIpChange: flag,
    notifyDnsSuccess: flag,
    notifyDnsFailure: flag,
    notifyConnectionLost: flag,
    notifyConnectionRecovered: flag,
    notifyJobStatus: flag,
    notifyAgentStatus: flag,
    notifySystemStartup: flag,
  },
  'Request body must be a JSON object.'
);

export async function GET() {
  try {
    const { settings, maskedWebhookUrl, isConfigured } = await notificationService.getSettings();

    // Sanitize settings to prevent leaking encrypted credentials or iv/tag
    const safeSettings = {
      id: settings.id,
      enabled: settings.enabled,
      provider: settings.provider,
      webhookUrlMasked: maskedWebhookUrl,
      isConfigured,
      botName: settings.botName,
      avatarUrl: settings.avatarUrl,
      minSeverity: settings.minSeverity,
      cooldownSeconds: settings.cooldownSeconds,
      errorThreshold: settings.errorThreshold,
      includeIpAddresses: settings.includeIpAddresses,
      timezone: settings.timezone,
      quietHoursEnabled: settings.quietHoursEnabled,
      quietHoursStart: settings.quietHoursStart,
      quietHoursEnd: settings.quietHoursEnd,
      periodicSummaryEnabled: settings.periodicSummaryEnabled,
      periodicSummarySchedule: settings.periodicSummarySchedule,
      notifyIpChange: settings.notifyIpChange,
      notifyDnsSuccess: settings.notifyDnsSuccess,
      notifyDnsFailure: settings.notifyDnsFailure,
      notifyConnectionLost: settings.notifyConnectionLost,
      notifyConnectionRecovered: settings.notifyConnectionRecovered,
      notifyJobStatus: settings.notifyJobStatus,
      notifyAgentStatus: settings.notifyAgentStatus,
      notifySystemStartup: settings.notifySystemStartup,
      status: settings.status,
      statusMessage: settings.statusMessage,
      lastTestedAt: settings.lastTestedAt,
      lastDeliveredAt: settings.lastDeliveredAt,
      lastFailedAt: settings.lastFailedAt,
      updatedAt: settings.updatedAt,
    };

    return NextResponse.json({ success: true, settings: safeSettings });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to fetch notification settings.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const parsed = settingsSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues.map((i) => i.message).join(' ') }, { status: 400 });
    }

    const updated = await notificationService.updateSettings(parsed.data);
    const { maskedWebhookUrl, isConfigured } = await notificationService.getSettings();

    await logAudit({
      action: 'SETTINGS_UPDATE',
      severity: 'INFO',
      description: 'Updated Discord notification configuration.',
      metadata: {
        enabled: updated.enabled,
        status: updated.status,
        isConfigured,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Notification settings updated successfully.',
      settings: {
        id: updated.id,
        enabled: updated.enabled,
        provider: updated.provider,
        webhookUrlMasked: maskedWebhookUrl,
        isConfigured,
        botName: updated.botName,
        avatarUrl: updated.avatarUrl,
        minSeverity: updated.minSeverity,
        cooldownSeconds: updated.cooldownSeconds,
        errorThreshold: updated.errorThreshold,
        includeIpAddresses: updated.includeIpAddresses,
        timezone: updated.timezone,
        quietHoursEnabled: updated.quietHoursEnabled,
        quietHoursStart: updated.quietHoursStart,
        quietHoursEnd: updated.quietHoursEnd,
        periodicSummaryEnabled: updated.periodicSummaryEnabled,
        periodicSummarySchedule: updated.periodicSummarySchedule,
        notifyIpChange: updated.notifyIpChange,
        notifyDnsSuccess: updated.notifyDnsSuccess,
        notifyDnsFailure: updated.notifyDnsFailure,
        notifyConnectionLost: updated.notifyConnectionLost,
        notifyConnectionRecovered: updated.notifyConnectionRecovered,
        notifyJobStatus: updated.notifyJobStatus,
        notifyAgentStatus: updated.notifyAgentStatus,
        notifySystemStartup: updated.notifySystemStartup,
        status: updated.status,
        statusMessage: updated.statusMessage,
        lastTestedAt: updated.lastTestedAt,
        lastDeliveredAt: updated.lastDeliveredAt,
        lastFailedAt: updated.lastFailedAt,
        updatedAt: updated.updatedAt,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to update notification settings.' },
      { status: 400 }
    );
  }
}
