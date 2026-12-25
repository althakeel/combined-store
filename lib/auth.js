import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { getDashboardPassword, getSessionSecret } from '@/lib/env';

export const SESSION_COOKIE = 'hamstore_session';

export function createSessionToken() {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(`ok:${getDashboardPassword()}`)
    .digest('hex');
}

export function isValidPassword(password) {
  const expected = getDashboardPassword();
  const given = String(password || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isValidSessionToken(token) {
  if (!token) return false;
  const expected = createSessionToken();
  const a = Buffer.from(String(token));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function isAuthenticated() {
  const jar = await cookies();
  return isValidSessionToken(jar.get(SESSION_COOKIE)?.value);
}

export function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, { status: 401 });
}
