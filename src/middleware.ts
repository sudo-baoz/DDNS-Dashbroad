import { NextRequest, NextResponse } from 'next/server';
import { checkHost, checkStateChange } from './lib/security';
import { isValidSession, SESSION_COOKIE } from './lib/session';

/** Reachable without signing in. Agents authenticate with their own token inside the route. */
const PUBLIC_PATHS = ['/login', '/api/auth/login', '/api/health', '/api/agent/update', '/icon.svg', '/favicon.ico'];

// No matcher: the host is checked for every request, including static files
export async function middleware(req: NextRequest) {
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

  return NextResponse.next();
}
