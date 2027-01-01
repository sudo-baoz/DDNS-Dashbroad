import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '@/lib/audit';
import { createSession, requireAdminPassword, SESSION_COOKIE, SESSION_SECONDS } from '@/lib/session';

const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;

// shortcut: one counter for all clients, because the client address comes from a header anyone can
// set. Someone on the network can lock the sign-in for 15 minutes; count per address once a trusted
// proxy can be configured. Existing sessions are not affected.
const globalForLogin = globalThis as unknown as { loginFailures?: { count: number; resetAt: number } };

const digest = (text: string) => createHash('sha256').update(text).digest();

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (typeof body?.password !== 'string') {
    return NextResponse.json({ error: 'Enter the password.' }, { status: 400 });
  }

  // No await between the check and the count, so parallel guesses cannot pass the limit
  let failures = globalForLogin.loginFailures;
  if (!failures || failures.resetAt <= Date.now()) {
    failures = globalForLogin.loginFailures = { count: 0, resetAt: Date.now() + WINDOW_MS };
  }
  if (failures.count >= MAX_FAILURES) {
    const seconds = Math.ceil((failures.resetAt - Date.now()) / 1000);
    return NextResponse.json(
      { error: `Too many wrong passwords. Try again in ${Math.ceil(seconds / 60)} min.` },
      { status: 429, headers: { 'Retry-After': String(seconds) } }
    );
  }
  if (!timingSafeEqual(digest(body.password), digest(requireAdminPassword()))) {
    failures.count++;
    await logAudit({ action: 'LOGIN_FAILED', severity: 'WARN', description: 'Sign-in with a wrong password.' });
    return NextResponse.json({ error: 'Wrong password.' }, { status: 401 });
  }

  globalForLogin.loginFailures = undefined;
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, await createSession(), {
    httpOnly: true,
    sameSite: 'strict',
    // The browser states how it reached us, also when a proxy ends HTTPS. Plain HTTP on a LAN must keep working
    secure: req.headers.get('origin')?.startsWith('https:') ?? false,
    path: '/',
    maxAge: SESSION_SECONDS,
  });
  return res;
}
