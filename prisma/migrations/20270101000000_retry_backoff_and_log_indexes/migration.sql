-- AlterTable
ALTER TABLE "DdnsJob" ADD COLUMN "failureCount" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "DdnsExecution_jobId_executedAt_idx" ON "DdnsExecution"("jobId", "executedAt");

-- CreateIndex
CREATE INDEX "DdnsExecution_executedAt_idx" ON "DdnsExecution"("executedAt");

-- CreateIndex
CREATE INDEX "IpHistory_recordId_changedAt_idx" ON "IpHistory"("recordId", "changedAt");

-- CreateIndex
CREATE INDEX "IpHistory_changedAt_idx" ON "IpHistory"("changedAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
