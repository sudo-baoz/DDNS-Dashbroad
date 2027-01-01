import { NextRequest, NextResponse } from 'next/server';
import { checkHost, checkStateChange } from './lib/security';
import { isValidSession, SESSION_COOKIE } from './lib/session';

/** Reachable without signing in. Agents authenticate with their own token inside the route. */
const PUBLIC_PATHS = ['/login', '/api/auth/login', '/api/health', '/api/agent/update', '/icon.svg', '/favicon.ico'];

/**
 * Scripts run only with the nonce of this response. Styles may be inline because React writes style
 * attributes. Images may come from any HTTPS host for the Discord avatar preview. There is no
 * upgrade-insecure-requests: most installations are plain HTTP on a LAN.
 */
function contentSecurityPolicy(nonce: string): string {
  const devOnly = process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''; // React's error overlay
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devOnly}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// No matcher: the host is checked for every request, including static files
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const refusedHost = checkHost(req);
  if (refusedHost) return refusedHost;

  if (pathname !== '/api/agent/update') {
    const refusedChange = checkStateChange(req);
    if (refusedChange) return refusedChange;
  }

  const isPublic = PUBLIC_PATHS.includes(pathname) || pathname.startsWith('/_next/');
  if (!isPublic && !(await isValidSession(req.cookies.get(SESSION_COOKIE)?.value))) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Sign in to continue.' }, { status: 401 });
    }
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    if (pathname !== '/') url.searchParams.set('next', pathname + req.nextUrl.search);
    return NextResponse.redirect(url, 307);
  }

  // Backward compatibility: the old setup page
  if (pathname === '/setup') {
    const url = req.nextUrl.clone();
    url.pathname = '/';
    return NextResponse.redirect(url, 307);
  }

  // Settings tabs that became pages of their own; old links and bookmarks keep working
  const tab = req.nextUrl.searchParams.get('tab');
  if (pathname === '/settings' && (tab === 'agents' || tab === 'notifications')) {
    const url = req.nextUrl.clone();
    url.pathname = `/${tab}`;
    url.searchParams.delete('tab');
    return NextResponse.redirect(url, 307);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce);
  // Next.js reads the nonce for its own scripts from the request header
  const headers = new Headers(req.headers);
  headers.set('Content-Security-Policy', csp);
  headers.set('x-nonce', nonce);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  // Only behind an HTTPS proxy: on plain HTTP it would be meaningless
  if (req.headers.get('x-forwarded-proto') === 'https') {
    res.headers.set('Strict-Transport-Security', 'max-age=15552000');
  }
  return res;
}
