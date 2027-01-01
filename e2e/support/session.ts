import { createSession, SESSION_COOKIE } from '../../src/lib/session';

/** The same values the Playwright configurations give to the servers. */
export const SERVER_SECRETS = { ENCRYPTION_KEY: '0123456789abcdef'.repeat(4), ADMIN_PASSWORD: 'correct horse battery' };

/** Browser state of someone who has signed in. login.spec.ts tests the form itself. */
export async function signedIn() {
  Object.assign(process.env, SERVER_SECRETS);
  const cookie = { name: SESSION_COOKIE, value: await createSession(), domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: false };
  return { cookies: [{ ...cookie, sameSite: 'Strict' as const }], origins: [] };
}
