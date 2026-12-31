import crypto from 'node:crypto';
import { getStoreEnv, getStoreEnvCandidates } from '@/lib/env';
import { STORES, STORE_IDS } from '@/lib/stores';

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function apiKey(storeId) {
  return getStoreEnv(storeId, 'NEXT_PUBLIC_FIREBASE_API_KEY');
}

function identityError(data, fallback) {
  const code = String(data?.error?.message || '');
  if (code.includes('EMAIL_EXISTS')) return fail('This email already has a sign-in account. Use that password, or invite the existing account.', 409);
  if (code.includes('INVALID_EMAIL')) return fail('Enter a valid email address.');
  if (code.includes('WEAK_PASSWORD') || code.includes('PASSWORD_DOES_NOT_MEET_REQUIREMENTS')) return fail('Use a password with at least 6 characters.');
  if (code.includes('OPERATION_NOT_ALLOWED')) return fail('Email and password sign-in is not enabled for this store.', 503);
  return fail(fallback, 502);
}

async function identity(storeId, path, body) {
  const key = apiKey(storeId);
  if (!key) throw fail(`Firebase sign-in is not configured for ${STORES[storeId].name}.`, 503);
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/${path}?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: `${STORES[storeId].siteUrl}/`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!response) throw fail('Could not reach Firebase. Try again.', 503);
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

function parseAccount(raw) {
  let value = String(raw || '').trim();
  if (/^(['"]).*\1$/s.test(value)) value = value.slice(1, -1);
  try {
    const account = JSON.parse(value);
    let key = String(account.private_key || '').replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\r/g, '').trim();
    if (key.includes('BEGIN') && !key.includes('\n')) {
      key = key.replace(/-----BEGIN ([A-Z ]+)-----/, '-----BEGIN $1-----\n').replace(/-----END ([A-Z ]+)-----/, '\n-----END $1-----\n');
    }
    return key && account.client_email ? { email: account.client_email, key: `${key}\n` } : null;
  } catch {
    return null;
  }
}

function b64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function adminToken(storeId) {
  const accounts = getStoreEnvCandidates(storeId, 'FIREBASE_SERVICE_ACCOUNT_KEY').map(parseAccount).filter(Boolean);
  let lastError = '';
  for (const account of accounts) {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
      iss: account.email,
      scope: 'https://www.googleapis.com/auth/identitytoolkit',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }))}`;
    const jwt = `${unsigned}.${crypto.createSign('RSA-SHA256').update(unsigned).sign(account.key).toString('base64url')}`;
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    const data = response ? await response.json().catch(() => ({})) : {};
    if (data.access_token) return data.access_token;
    lastError = data.error || 'token failed';
  }
  throw fail(`Could not update the existing ${STORES[storeId].name} sign-in account${lastError ? ` (${lastError})` : ''}.`, 502);
}

async function adminIdentity(storeId, path, body) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await adminToken(storeId)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!response) throw fail(`Could not reach Firebase. Try again.`, 503);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw fail(data?.error?.message || `Could not update the ${STORES[storeId].name} sign-in account.`, 502);
  return data;
}

async function useExistingLogin(storeId, { email, password, name }) {
  const found = await adminIdentity(storeId, 'accounts:lookup', { email: [email] });
  const uid = String(found?.users?.[0]?.localId || '');
  if (!uid) throw fail(`This email already has a sign-in account, but the ${STORES[storeId].name} account could not be opened.`, 409);
  await adminIdentity(storeId, 'accounts:update', {
    localId: uid,
    email,
    password,
    ...(name ? { displayName: name } : {}),
  });
  const signed = await identity(storeId, 'accounts:signInWithPassword', {
    email,
    password,
    returnSecureToken: true,
  });
  if (!signed.ok || !signed.data.localId) throw identityError(signed.data, `Could not open the existing ${STORES[storeId].name} sign-in account.`);
  return { uid: signed.data.localId, idToken: signed.data.idToken || '' };
}

export async function createFirebaseUser(storeId, { email, password, name }) {
  const created = await identity(storeId, 'accounts:signUp', {
    email,
    password,
    displayName: name || '',
    returnSecureToken: true,
  });
  if (!created.ok && String(created.data?.error?.message || '').includes('EMAIL_EXISTS')) {
    return useExistingLogin(storeId, { email, password, name });
  }
  if (!created.ok) throw identityError(created.data, `Could not create the ${STORES[storeId].name} sign-in account.`);
  if (name && created.data.idToken) {
    await identity(storeId, 'accounts:update', { idToken: created.data.idToken, displayName: name, returnSecureToken: false }).catch(() => null);
  }
  return { uid: created.data.localId, idToken: created.data.idToken || '' };
}

export async function sendFirebaseVerification(storeId, idToken) {
  if (!idToken) throw fail('The account was saved, but the verification email could not be sent.', 502);
  const sent = await identity(storeId, 'accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken });
  if (!sent.ok) throw fail('The account was saved, but the verification email could not be sent.', 502);
  return true;
}

export async function createStoreLogins({ email, password, name }) {
  const created = [];
  for (const storeId of STORE_IDS) {
    created.push({ storeId, ...(await createFirebaseUser(storeId, { email, password, name })) });
  }
  return created;
}
