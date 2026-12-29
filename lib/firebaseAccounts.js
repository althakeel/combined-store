import { getStoreEnv } from '@/lib/env';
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

export async function createFirebaseUser(storeId, { email, password, name }) {
  const created = await identity(storeId, 'accounts:signUp', {
    email,
    password,
    displayName: name || '',
    returnSecureToken: true,
  });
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
