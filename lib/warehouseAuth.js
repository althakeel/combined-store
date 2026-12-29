import crypto from 'node:crypto';
import { getStoreEnv } from '@/lib/env';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS } from '@/lib/stores';
import { getMember } from '@/lib/team';

const UNAUTH = {
  error: 'Unauthorized',
  hint: 'Send x-warehouse-key or Authorization: Bearer <Firebase ID token>',
};

const storeIdCache = globalThis.__warehouseStoreIds || (globalThis.__warehouseStoreIds = new Map());

function fail(message, status = 401, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  return error;
}

export function unauthorizedBody() {
  return { ...UNAUTH };
}

function timingSafeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (!left.length || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function hostStore(request) {
  const host = String(request.headers.get('x-forwarded-host') || request.headers.get('host') || '').toLowerCase();
  if (host.includes('hamody')) return 'hamody';
  if (host.includes('store1920')) return 'store1920';
  return '';
}

function decodeJwtPart(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

function bearerToken(request) {
  const header = String(request.headers.get('authorization') || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function storeFromTokenAud(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return '';
  try {
    const claims = decodeJwtPart(parts[1]);
    const aud = String(claims.aud || '');
    return STORE_IDS.find((storeId) => getStoreEnv(storeId, 'NEXT_PUBLIC_FIREBASE_PROJECT_ID') === aud) || '';
  } catch {
    return '';
  }
}

function warehouseKey(storeId) {
  return String(getStoreEnv(storeId, 'WAREHOUSE_SCANNER_API_KEY') || '').trim();
}

function storeFromWarehouseKey(provided) {
  if (!provided) return '';
  return STORE_IDS.find((storeId) => {
    const configured = warehouseKey(storeId);
    return configured && timingSafeEqual(provided, configured);
  }) || '';
}

export async function mongoStoreId(storeId) {
  const cached = storeIdCache.get(storeId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const envId = String(getStoreEnv(storeId, 'WAREHOUSE_STORE_ID') || '').trim();
  if (envId) {
    storeIdCache.set(storeId, { value: envId, expiresAt: Date.now() + 60_000 });
    return envId;
  }
  const db = await getStoreDb(storeId);
  const store = await db.collection('stores').findOne(
    { status: { $ne: 'rejected' } },
    { projection: { _id: 1, name: 1, userId: 1, email: 1, status: 1 } },
  );
  const value = store?._id ? String(store._id) : '';
  if (value) storeIdCache.set(storeId, { value, expiresAt: Date.now() + 60_000 });
  return value;
}

export async function loadStoreDoc(storeId) {
  const db = await getStoreDb(storeId);
  return db.collection('stores').findOne({ status: { $ne: 'rejected' } });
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

export async function verifyStoreFirebaseToken(storeId, idToken) {
  const apiKey = getStoreEnv(storeId, 'NEXT_PUBLIC_FIREBASE_API_KEY');
  const projectId = getStoreEnv(storeId, 'NEXT_PUBLIC_FIREBASE_PROJECT_ID');
  if (!apiKey || !projectId) throw fail('Firebase sign-in is not configured for this store.', 503);
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw fail('Please sign in again.');
  let header;
  let claims;
  try {
    header = decodeJwtPart(parts[0]);
    claims = decodeJwtPart(parts[1]);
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
    headers: { 'Content-Type': 'application/json', Referer: `${STORES[storeId].siteUrl}/` },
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
    name: String(account.displayName || claims.name || '').trim(),
    photo: String(account.photoUrl || ''),
  };
}

function truthyPermission(value) {
  return value === true || value === 'view' || value === 'edit';
}

function warehousePermissions({ isOwner, hubMember, storeUser }) {
  if (isOwner) {
    return { inventory: true, warehouse: true, orders: true };
  }
  if (hubMember) {
    return { inventory: true, warehouse: true, orders: true };
  }
  const raw = storeUser?.permissions || {};
  const inventory = raw.inventory === undefined ? true : truthyPermission(raw.inventory);
  const orders = raw.orders === undefined ? true : truthyPermission(raw.orders);
  const warehouse = raw.warehouse === undefined ? (inventory || orders) : truthyPermission(raw.warehouse);
  return { inventory, warehouse, orders };
}

export async function resolveSellerAccess(storeId, tokenUser) {
  const db = await getStoreDb(storeId);
  const store = await loadStoreDoc(storeId);
  if (!store) return null;
  const mongoId = String(store._id);
  const uid = String(tokenUser.uid || '');
  const email = String(tokenUser.email || '').trim().toLowerCase();

  const isOwner = Boolean(store.userId && String(store.userId) === uid)
    || Boolean(email && String(store.email || '').trim().toLowerCase() === email);

  let storeUser = null;
  if (!isOwner) {
    storeUser = await db.collection('storeusers').findOne({
      storeId: mongoId,
      status: { $in: ['approved', 'pending', 'invited'] },
      $or: [{ userId: uid }, ...(email ? [{ email }] : [])],
    });
    if (storeUser && String(storeUser.userId || '') !== uid) {
      await db.collection('storeusers').updateOne(
        { _id: storeUser._id },
        { $set: { userId: uid, status: 'approved', updatedAt: new Date() } },
      );
      storeUser = { ...storeUser, userId: uid, status: 'approved' };
    }
  }

  const hubMember = email ? await getMember(email) : null;
  if (hubMember?.requireEmailVerification && tokenUser.verified !== true) return null;
  const hubOk = Boolean(hubMember && hubMember.status !== 'disabled');

  if (!isOwner && !storeUser && !hubOk) return null;

  const owner = isOwner || Boolean(hubMember?.superAdmin);
  const permissions = warehousePermissions({ isOwner: owner, hubMember: hubOk ? hubMember : null, storeUser });
  return {
    isSeller: true,
    isOwner: owner,
    userId: uid,
    email,
    name: tokenUser.name || storeUser?.username || hubMember?.name || email,
    accessRole: owner ? 'owner' : (storeUser?.role || 'member'),
    permissions,
    storeInfo: {
      _id: mongoId,
      name: store.name || STORES[storeId].name,
      email: String(store.email || '').trim().toLowerCase(),
    },
    mongoStoreId: mongoId,
  };
}

export function resolveWarehouseStore(request) {
  const host = hostStore(request);
  const key = String(request.headers.get('x-warehouse-key') || '').trim();
  const token = bearerToken(request);
  const keyStore = storeFromWarehouseKey(key);
  const tokenStore = token ? storeFromTokenAud(token) : '';
  const storeId = host || keyStore || tokenStore;
  if (host && keyStore && host !== keyStore) return { storeId: host, mismatch: true };
  if (host && tokenStore && host !== tokenStore) return { storeId: host, mismatch: true };
  return { storeId, mismatch: false, key, token, keyStore, tokenStore, host };
}

export async function getWarehouseApiContext(request, { sellerOnly = false, deviceOnly = false } = {}) {
  const resolved = resolveWarehouseStore(request);
  const storeId = resolved.storeId;
  if (!storeId || resolved.mismatch) return null;

  const providedKey = String(request.headers.get('x-warehouse-key') || '').trim();
  const configuredKey = warehouseKey(storeId);
  const keyOk = Boolean(configuredKey && providedKey && timingSafeEqual(providedKey, configuredKey));

  if (deviceOnly) {
    if (!keyOk) return null;
    return {
      storeId,
      mongoStoreId: await mongoStoreId(storeId),
      authType: 'warehouse_key',
      actor: { uid: 'warehouse-app', name: 'Warehouse app', email: '' },
    };
  }

  if (!sellerOnly && keyOk) {
    return {
      storeId,
      mongoStoreId: await mongoStoreId(storeId),
      authType: 'warehouse_key',
      actor: { uid: 'warehouse-app', name: 'Warehouse app', email: '' },
    };
  }

  const token = bearerToken(request);
  if (!token) return null;
  try {
    const decoded = await verifyStoreFirebaseToken(storeId, token);
    const access = await resolveSellerAccess(storeId, decoded);
    if (!access) return null;
    return {
      storeId,
      mongoStoreId: access.mongoStoreId,
      authType: 'seller',
      actor: {
        uid: decoded.uid,
        name: decoded.name || decoded.email || 'Store staff',
        email: decoded.email,
      },
      access,
      decodedToken: decoded,
    };
  } catch {
    return null;
  }
}

export async function requireWarehouseAuth(request, options = {}) {
  const context = await getWarehouseApiContext(request, options);
  if (!context?.storeId || !context?.mongoStoreId) {
    const error = fail('Unauthorized', 401, { body: unauthorizedBody() });
    throw error;
  }
  return context;
}

export function jsonAuthError(error) {
  if (error?.status === 401) return unauthorizedBody();
  return { error: error?.message || 'Unauthorized' };
}
