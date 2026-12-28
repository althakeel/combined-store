import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { getMongoUri, getSessionSecret } from '@/lib/env';
import { firebaseStore } from '@/lib/firebase';
import { getMember } from '@/lib/team';
import { canEdit, canView } from '@/lib/access';

export const SESSION_COOKIE = 'hamstore_session';
export const SESSION_SECONDS = 60 * 60 * 24 * 14;

function secret() {
  if (!globalThis.__hubSessionKey) {
    const store = firebaseStore();
    globalThis.__hubSessionKey = crypto.createHash('sha256')
      .update(`hub-session-v2:${getSessionSecret()}:${getMongoUri(store) || ''}`)
      .digest();
  }
  return globalThis.__hubSessionKey;
}

function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function createSessionToken({ email, uid }) {
  const payload = Buffer.from(JSON.stringify({ email, uid, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function readSessionToken(token) {
  const [payload, signature, extra] = String(token || '').split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.email && data.exp > Date.now() / 1000 ? data : null;
  } catch {
    return null;
  }
}

export async function getCurrentUser() {
  const jar = await cookies();
  const session = readSessionToken(jar.get(SESSION_COOKIE)?.value);
  if (!session) return null;
  const member = await getMember(session.email);
  if (!member || member.status !== 'active') return null;
  return member;
}

export async function isAuthenticated() {
  return Boolean(await getCurrentUser());
}

export function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, { status: 401 });
}

export function forbidden(message = 'You do not have access to this.') {
  return Response.json({ error: message }, { status: 403 });
}

// Returns an error response when the signed-in user lacks access to every listed section.
export async function authorize(sections, level = 'view') {
  const user = await getCurrentUser();
  if (!user) return unauthorized();
  const list = Array.isArray(sections) ? sections : [sections];
  const allowed = list.some((section) => (level === 'edit' ? canEdit(user, section) : canView(user, section)));
  if (allowed) return null;
  return forbidden(level === 'edit' ? 'You only have view access here.' : 'You do not have access to this page.');
}
