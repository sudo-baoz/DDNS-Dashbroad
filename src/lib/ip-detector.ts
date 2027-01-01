import dns from 'node:dns/promises';
import net from 'node:net';
import { isPublicIp } from './ip-ranges';

// Strict IPv4 validation regex
const IPV4_REGEX = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

// Strict IPv6 validation regex (standard + compressed)
const IPV6_REGEX =
  /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]+|::(ffff(:0{1,4})?:)?((25[0-5]|(2[0-4]|1{0,1}[0-9])?[0-9])\.){3}(25[0-5]|(2[0-4]|1{0,1}[0-9])?[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9])?[0-9])\.){3}(25[0-5]|(2[0-4]|1{0,1}[0-9])?[0-9]))$/;

export const DEFAULT_IPV4_SERVICES = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://ifconfig.me/ip',
  'https://checkip.amazonaws.com',
];

export const DEFAULT_IPV6_SERVICES = [
  'https://api6.ipify.org',
  'https://ipv6.icanhazip.com',
];

/**
 * Validate if a string is a valid IPv4 address, public or not.
 */
export function isValidIPv4(ip: string): boolean {
  if (!ip || typeof ip !== 'string') return false;
  const trimmed = ip.trim();
  if (net.isIPv4(trimmed) && IPV4_REGEX.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Validate if a string is a valid IPv6 address.
 */
export function isValidIPv6(ip: string): boolean {
  if (!ip || typeof ip !== 'string') return false;
  const trimmed = ip.trim();
  if (net.isIPv6(trimmed) && IPV6_REGEX.test(trimmed)) {
    return true;
  }
  return false;
}

export type IpVersion = 'IPv4' | 'IPv6';

export function getIpVersion(ip: string): IpVersion | null {
  if (isValidIPv4(ip)) return 'IPv4';
  if (isValidIPv6(ip)) return 'IPv6';
  return null;
}

/**
 * Canonical text form, so equivalent IPv6 spellings compare equal
 * (2001:DB8:0:0::1 and 2001:db8::1). Unparseable input is returned trimmed and lowercased.
 */
export function normalizeIp(ip: string): string {
  const trimmed = ip.trim().toLowerCase();
  if (!net.isIPv6(trimmed)) return trimmed;
  try {
    return new URL(`http://[${trimmed}]`).hostname.slice(1, -1);
  } catch {
    return trimmed; // zone-scoped addresses (fe80::1%eth0) are not valid in URLs
  }
}

export function isSameIp(a: string, b: string): boolean {
  return normalizeIp(a) === normalizeIp(b);
}

export interface IPDetectionResult {
  ip: string | null;
  serviceUsed: string | null;
  error?: string;
  latencyMs: number;
}

const MAX_REDIRECTS = 3;

/** Throws unless the URL is http(s) and every address its host resolves to is public. */
async function assertPublicUrl(url: URL) {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http and https are allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || !addresses.every(isPublicIp)) throw new Error('the address is on a private network');
}

/**
 * Fetch text from a mirror with strict timeout. Every hop must lead to a public address, so a mirror
 * cannot be used to reach services on this network.
 * shortcut: fetch resolves the name again, so a mirror that changes its DNS answer in between gets one
 * blind request through; its answer is never shown. Pin the address with an undici Agent if that matters.
 */
async function fetchWithTimeout(service: string, timeoutMs: number = 5000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timed out')), timeoutMs);
  const timedOut = new Promise<never>((_, reject) =>
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason))
  );

  const load = async () => {
    let url = new URL(service);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertPublicUrl(url);
      const res = await fetch(url, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'PulseDNS-DDNS-Engine/1.0',
          Accept: 'text/plain',
        },
      });
      const location = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (location) {
        await res.body?.cancel();
        url = new URL(location, url);
        continue;
      }
      // Nothing the other side wrote may appear in the message, not even the status text
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.text()).trim();
    }
    throw new Error('too many redirects');
  };

  try {
    return await Promise.race([load(), timedOut]); // DNS lookups cannot be aborted
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detect public IPv4 using fallback services.
 */
export async function detectPublicIPv4(services: string[] = DEFAULT_IPV4_SERVICES, timeoutMs = 5000): Promise<IPDetectionResult> {
  const start = Date.now();
  let lastError = 'No IPv4 detection services responded';

  for (const service of services) {
    try {
      const response = await fetchWithTimeout(service.trim(), timeoutMs);
      if (isValidIPv4(response) && isPublicIp(response)) {
        return {
          ip: response,
          serviceUsed: service.trim(),
          latencyMs: Date.now() - start,
        };
      } else {
        lastError = `Service ${service} did not return a public IPv4 address`;
      }
    } catch (err: any) {
      lastError = `Failed ${service}: ${err.message}`;
    }
  }

  return {
    ip: null,
    serviceUsed: null,
    error: lastError,
    latencyMs: Date.now() - start,
  };
}

/**
 * Detect public IPv6 using fallback services.
 * Note: If the host has no IPv6 connectivity, this will safely return null without throwing.
 */
export async function detectPublicIPv6(services: string[] = DEFAULT_IPV6_SERVICES, timeoutMs = 4000): Promise<IPDetectionResult> {
  const start = Date.now();
  let lastError = 'No IPv6 detection services responded (host may lack IPv6 connectivity)';

  for (const service of services) {
    try {
      const response = await fetchWithTimeout(service.trim(), timeoutMs);
      if (isValidIPv6(response) && isPublicIp(response)) {
        return {
          ip: response,
          serviceUsed: service.trim(),
          latencyMs: Date.now() - start,
        };
      } else {
        lastError = `Service ${service} did not return a public IPv6 address`;
      }
    } catch (err: any) {
      lastError = `Failed ${service}: ${err.message}`;
    }
  }

  return {
    ip: null,
    serviceUsed: null,
    error: lastError,
    latencyMs: Date.now() - start,
  };
}
