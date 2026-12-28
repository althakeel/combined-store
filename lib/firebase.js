import crypto from 'node:crypto';
import { getStoreEnv } from '@/lib/env';
import { STORES } from '@/lib/stores';

export function firebaseStore() {
  return process.env.DASHBOARD_FIREBASE_STORE === 'hamody' ? 'hamody' : 'store1920';
}

function setting(key) {
  return String(process.env[`DASHBOARD_FIREBASE_${key}`] || '').trim() || getStoreEnv(firebaseStore(), `NEXT_PUBLIC_FIREBASE_${key}`);
}

export function firebaseConfig() {
  return {
    apiKey: setting('API_KEY'),
    authDomain: setting('AUTH_DOMAIN'),
    projectId: setting('PROJECT_ID'),
    appId: setting('APP_ID'),
  };
}

export function superAdminEmail() {
  return String(process.env.DASHBOARD_SUPER_ADMIN || 'althakeel.com@gmail.com').trim().toLowerCase();
}

function fail(message, status = 401, code = '') {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function certs() {
  const cached = globalThis.__hubFirebaseCerts;
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com', {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw fail('Could not reach Firebase. Try again.', 503);
  const value = await response.json();
  const age = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1]) || 3600;
  globalThis.__hubFirebaseCerts = { value, expiresAt: Date.now() + age * 1000 };
  return value;
}

function decode(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

export async function verifyFirebaseToken(idToken) {
  const { apiKey, projectId } = firebaseConfig();
  if (!apiKey || !projectId) throw fail('Firebase sign-in is not configured on this dashboard.', 503);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw fail('Please sign in again.');
  let header;
  let claims;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
  } catch {
    throw fail('Please sign in again.');
  }
  const cert = header.alg === 'RS256' ? (await certs())[header.kid] : null;
  const valid = cert && crypto.createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(cert, Buffer.from(parts[2], 'base64url'));
  const now = Date.now() / 1000;
  if (!valid || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`
    || !claims.sub || claims.exp < now - 60 || claims.iat > now + 300) {
    throw fail('Your sign-in expired. Please sign in again.');
  }

  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: `${STORES[firebaseStore()].siteUrl}/` },
    body: JSON.stringify({ idToken }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!response) throw fail('Could not reach Firebase. Try again.', 503);
  const data = await response.json().catch(() => ({}));
  const account = data.users?.[0];
  if (!response.ok || !account || account.localId !== claims.sub) throw fail('Please sign in again.');
  if (account.disabled) throw fail('This account is disabled.', 403);
  const email = String(account.email || '').trim().toLowerCase();
  if (!email) throw fail('This account has no email address.', 403);
  return {
    uid: account.localId,
    email,
    verified: account.emailVerified === true,
    name: String(account.displayName || '').trim(),
    photo: String(account.photoUrl || ''),
  };
}
