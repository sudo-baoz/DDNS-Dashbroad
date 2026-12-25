-- AlterTable
ALTER TABLE "RemoteAgent" ADD COLUMN "lastReportedIPv4" TEXT;
ALTER TABLE "RemoteAgent" ADD COLUMN "lastReportedIPv4At" DATETIME;
ALTER TABLE "RemoteAgent" ADD COLUMN "lastReportedIPv6" TEXT;
ALTER TABLE "RemoteAgent" ADD COLUMN "lastReportedIPv6At" DATETIME;

-- AlterTable
ALTER TABLE "DnsRecord" ADD COLUMN "nextReconcileAt" DATETIME;
ALTER TABLE "DnsRecord" ADD COLUMN "reconcileError" TEXT;

-- Backfill: copy the single legacy address into the matching family.
-- "lastReportedIp" itself is never modified, so NULL or unrecognised values stay inspectable.
UPDATE "RemoteAgent"
SET "lastReportedIPv4" = trim("lastReportedIp"), "lastReportedIPv4At" = "lastSeenAt"
WHERE CASE
  WHEN trim("lastReportedIp") GLOB '*[^0-9.]*' THEN 0
  WHEN trim("lastReportedIp") NOT GLOB '[0-9]*.[0-9]*.[0-9]*.[0-9]*' THEN 0
  ELSE (
    SELECT count(*) = 4 AND min(length("value") BETWEEN 1 AND 3 AND CAST("value" AS INTEGER) <= 255)
    FROM json_each('["' || replace(trim("lastReportedIp"), '.', '","') || '"]')
  )
END;

UPDATE "RemoteAgent"
SET "lastReportedIPv6" = trim("lastReportedIp"), "lastReportedIPv6At" = "lastSeenAt"
WHERE trim("lastReportedIp") GLOB '*:*:*'
  AND trim("lastReportedIp") NOT GLOB '*[^0-9A-Fa-f:.]*'
  AND length(trim("lastReportedIp")) <= 45;
