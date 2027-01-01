import { NextRequest, NextResponse } from 'next/server';
import { isPrivateIp } from './ip-ranges';

/**
 * Which host names may be used to reach PulseDNS, and which websites may change its data.
 *
 * 1. Every request must name a known host. A DNS rebinding attack reaches this server under the
 *    attacker's own domain, so it is refused here, for reading as well as for writing.
 * 2. A request that changes data must come from the page this server delivered itself (same Origin)
 *    and be JSON, which a form on another website cannot send.
 *
 * X-Forwarded-Host is ignored: any client can send it. A reverse proxy must pass the Host header on.
 */

/** TRUSTED_HOSTS, and its older name TRUSTED_ORIGINS: host names or origins, separated by commas. */
function configuredHosts() {
  return `${process.env.TRUSTED_HOSTS ?? ''},${process.env.TRUSTED_ORIGINS ?? ''}`
    .split(',')
    .map((entry) => entry.trim().replace(/^["']|["']$/g, ''))
    .flatMap((entry) => {
      const hasScheme = /^https?:\/\//i.test(entry);
      const url = hasScheme ? entry : `http://${entry}`;
      if (!entry || !URL.canParse(url)) return [];
      const { origin, host, hostname } = new URL(url);
      return [{ origin: hasScheme ? origin : null, host, hostname }];
    });
}

/** Whether a Host header names this installation. The port does not matter: rebinding needs a name. */
export function isTrustedHost(host: string): boolean {
  if (!/^[a-z0-9._:[\]-]+$/i.test(host) || !URL.canParse(`http://${host}`)) return false;
  const { hostname } = new URL(`http://${host}`);
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.home.arpa') ||
    isPrivateIp(hostname.replace(/^\[|\]$/g, '')) ||
    configuredHosts().some((entry) => entry.hostname === hostname)
  );
}

function isAllowedOrigin(origin: string, host: string): boolean {
  if (!URL.canParse(origin)) return false; // also "null", sent by sandboxed pages
  const url = new URL(origin);
  const own = `${url.protocol}//${host}`; // with the origin's scheme, so ":443" and no port compare equal
  return (
    (URL.canParse(own) && new URL(own).origin === url.origin) ||
    configuredHosts().some((entry) => (entry.origin ? entry.origin === url.origin : entry.host === url.host))
  );
}

const forbidden = (error: string) => NextResponse.json({ error: `Forbidden: ${error}` }, { status: 403 });

/** Returns the refusal, or null when the request may continue. */
export function checkHost(req: NextRequest): NextResponse | null {
  const host = req.headers.get('host') ?? '';
  if (isTrustedHost(host)) return null;
  return forbidden(`host ${JSON.stringify(host)} is not allowed. Add it to TRUSTED_HOSTS if it belongs to this installation.`);
}

/** Returns the refusal, or null when the request may continue. */
export function checkStateChange(req: NextRequest): NextResponse | null {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return null;

  const origin = req.headers.get('origin');
  if (!origin) return forbidden('requests that change data need an Origin header.');
  if (!isAllowedOrigin(origin, req.headers.get('host') ?? '')) {
    return forbidden(`origin ${JSON.stringify(origin)} may not change data. It must match the host and port of the dashboard, or be listed in TRUSTED_HOSTS.`);
  }
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return NextResponse.json({ error: 'Content-Type must be application/json.' }, { status: 415 });
  }
  return null;
}
