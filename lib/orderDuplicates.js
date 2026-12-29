import { getStoreDb } from '@/lib/mongo';

const IDENTITY_PROJECTION = {
  guestName: 1,
  guestEmail: 1,
  guestPhone: 1,
  alternatePhone: 1,
  'shippingAddress.name': 1,
  'shippingAddress.email': 1,
  'shippingAddress.phone': 1,
  'shippingAddress.alternatePhone': 1,
};

const cache = globalThis.__orderDuplicateIndex || (globalThis.__orderDuplicateIndex = new Map());
const TTL = 20 * 1000;

function collapse(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

export function normalizeDuplicateName(value) {
  const name = collapse(value).toLowerCase();
  if (!name || name.length < 3) return '';
  if (name === 'guest' || name === 'customer' || name.includes('@')) return '';
  return name;
}

export function normalizeDuplicateEmail(value) {
  const email = collapse(value).toLowerCase();
  return email.includes('@') ? email : '';
}

export function normalizeDuplicatePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 9) return '';
  return digits.slice(-9);
}

export function orderDuplicateIdentity(order = {}) {
  const address = order.shippingAddress || {};
  return {
    name: normalizeDuplicateName(address.name || order.guestName || ''),
    email: normalizeDuplicateEmail(address.email || order.guestEmail || ''),
    phone: normalizeDuplicatePhone(address.phone || order.guestPhone || order.alternatePhone || address.alternatePhone || ''),
  };
}

function orderKey(storeId, id) {
  return `${storeId}:${String(id)}`;
}

function addHit(map, key, ref) {
  if (!key) return;
  const list = map.get(key) || [];
  list.push(ref);
  map.set(key, list);
}

function fieldCount(map, key) {
  return key ? (map.get(key)?.length || 0) : 0;
}

export function tagDuplicateOrder(index, storeId, order) {
  if (!index) return null;
  const identity = orderDuplicateIdentity(order);
  const nameCount = fieldCount(index.byName, identity.name);
  const phoneCount = fieldCount(index.byPhone, identity.phone);
  const emailCount = fieldCount(index.byEmail, identity.email);
  const reasons = [];
  if (nameCount > 1) reasons.push({ field: 'name', label: 'Name', count: nameCount });
  if (phoneCount > 1) reasons.push({ field: 'phone', label: 'Phone', count: phoneCount });
  if (emailCount > 1) reasons.push({ field: 'email', label: 'Email', count: emailCount });
  if (!reasons.length) return null;
  return {
    duplicate: true,
    reasons,
    label: reasons.map((reason) => `${reason.label} ×${reason.count}`).join(' · '),
  };
}

export function duplicateIdsForStore(index, storeId) {
  return index?.idsByStore?.[storeId] || [];
}

async function loadIdentityRows(storeId, query) {
  const db = await getStoreDb(storeId);
  return db.collection('orders').find(query, { projection: IDENTITY_PROJECTION }).toArray();
}

export async function buildDuplicateIndex(storeIds, query, onProgress) {
  const cacheKey = JSON.stringify({ storeIds, query });
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  onProgress?.('duplicates', 0, storeIds.length);
  const byName = new Map();
  const byPhone = new Map();
  const byEmail = new Map();
  const rowsByStore = {};

  for (const [index, storeId] of storeIds.entries()) {
    const rows = await loadIdentityRows(storeId, query);
    rowsByStore[storeId] = rows;
    for (const order of rows) {
      const identity = orderDuplicateIdentity(order);
      const ref = { storeId, id: String(order._id) };
      addHit(byName, identity.name, ref);
      addHit(byPhone, identity.phone, ref);
      addHit(byEmail, identity.email, ref);
    }
    onProgress?.('duplicates', index + 1, storeIds.length);
  }

  const idsByStore = Object.fromEntries(storeIds.map((storeId) => [storeId, []]));
  const seen = new Set();
  for (const storeId of storeIds) {
    for (const order of rowsByStore[storeId] || []) {
      const tag = tagDuplicateOrder({ byName, byPhone, byEmail }, storeId, order);
      if (!tag) continue;
      const key = orderKey(storeId, order._id);
      if (seen.has(key)) continue;
      seen.add(key);
      idsByStore[storeId].push(order._id);
    }
  }

  const value = { byName, byPhone, byEmail, idsByStore };
  cache.set(cacheKey, { value, expiresAt: Date.now() + TTL });
  return value;
}
