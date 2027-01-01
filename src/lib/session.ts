// Not from 'jose': the rest of it uses APIs the middleware does not have
import { SignJWT } from 'jose/jwt/sign';
import { jwtVerify } from 'jose/jwt/verify';

// Used by the middleware too, so only Web APIs here

export const SESSION_COOKIE = 'pulsedns_session';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MIN_PASSWORD_LENGTH = 12;

/** Return ADMIN_PASSWORD, or throw when it is missing or too short. */
export function requireAdminPassword(): string {
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (password.trim().length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `ADMIN_PASSWORD ${password.trim() ? `is shorter than ${MIN_PASSWORD_LENGTH} characters` : 'is not set'}. ` +
        'It is the password for signing in to the dashboard. Set it in .env.'
    );
  }
  return password;
}

/** Depends on the password, so changing it ends every session. */
async function signingKey(): Promise<Uint8Array> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(process.env.ENCRYPTION_KEY),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(`session:${requireAdminPassword()}`)));
}

export async function createSession(): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(Math.floor(Date.now() / 1000) + SESSION_SECONDS)
    .sign(await signingKey());
}

export async function isValidSession(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    await jwtVerify(token, await signingKey(), { algorithms: ['HS256'], requiredClaims: ['exp'] });
    return true;
  } catch {
    return false;
  }
}
