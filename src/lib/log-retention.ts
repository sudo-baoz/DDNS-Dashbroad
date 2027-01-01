import prisma from './prisma';

const DEFAULT_DAYS = 90;

function retentionDays(): number {
  const days = Number(process.env.LOG_RETENTION_DAYS);
  return Number.isInteger(days) && days >= 1 ? days : DEFAULT_DAYS;
}

/** Delete executions, audit entries and IP changes older than LOG_RETENTION_DAYS. */
export async function pruneOldLogs(): Promise<void> {
  const cutoff = new Date(Date.now() - retentionDays() * 24 * 60 * 60 * 1000);
  await prisma.ddnsExecution.deleteMany({ where: { executedAt: { lt: cutoff } } });
  await prisma.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
  // The newest change of each record stays: the dashboard shows it as the current address
  await prisma.$executeRaw`DELETE FROM "IpHistory" WHERE "changedAt" < ${cutoff.getTime()} AND EXISTS (
    SELECT 1 FROM "IpHistory" AS newer
    WHERE newer."recordId" = "IpHistory"."recordId" AND newer."changedAt" > "IpHistory"."changedAt")`;
}
