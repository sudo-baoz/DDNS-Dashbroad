const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// Either all eight groups or a "::", so that times such as 12:30:45 are left alone
const IPV6 = /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?)(?![\w:])/gi;
const HOSTNAME = /\b(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+[a-z]{2,}\b/gi;

export const MASK = '••••••';

/** Hide IP addresses, and optionally host names, anywhere in a text. */
export function maskText(text: string, hideDomains = false): string {
  const masked = text.replace(IPV4, MASK).replace(IPV6, MASK);
  return hideDomains ? masked.replace(HOSTNAME, MASK) : masked;
}
