/** What the browser may know about rows that also hold secrets (encrypted credentials, token hashes). */
export const publicProvider = {
  select: { id: true, name: true, provider: true, status: true, statusMessage: true, lastVerifiedAt: true },
} as const;
export const publicAgent = {
  select: {
    id: true,
    name: true,
    lastSeenAt: true,
    lastReportedIPv4: true,
    lastReportedIPv4At: true,
    lastReportedIPv6: true,
    lastReportedIPv6At: true,
  },
} as const;
