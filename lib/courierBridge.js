import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { PDFDocument } from 'pdf-lib';
import { getStoreEnv, getStoreEnvCandidates, getStoreRoot } from '@/lib/env';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { nextDropAwb, shipmentSummary } from '@/lib/courier';

const tokens = globalThis.__courierTokens || (globalThis.__courierTokens = new Map());
const configs = globalThis.__courierConfigs || (globalThis.__courierConfigs = new Map());

function fail(message, status = 400, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  return error;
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

function serviceAccounts(storeId) {
  const sources = getStoreEnvCandidates(storeId, 'FIREBASE_SERVICE_ACCOUNT_KEY');
  const root = getStoreRoot(storeId);
  const files = getStoreEnvCandidates(storeId, 'FIREBASE_SERVICE_ACCOUNT_KEY_PATH')
    .map((file) => (path.isAbsolute(file) ? file : root ? path.resolve(root, file) : ''))
    .concat(root ? [path.join(root, 'firebase-service-account.json')] : []);
  for (const file of files) {
    if (file && fs.existsSync(file)) sources.push(fs.readFileSync(file, 'utf8'));
  }
  const seen = new Set();
  const accounts = sources.map(parseAccount).filter((account) => {
    if (!account || seen.has(account.key)) return false;
    seen.add(account.key);
    return true;
  });
  if (!accounts.length) throw fail(`${STORES[storeId].name} courier access is not configured on this dashboard.`, 503);
  return accounts;
}

function b64url(value) {
  return Buffer.from(value).toString('base64url');
}

const owners = globalThis.__courierOwners || (globalThis.__courierOwners = new Map());
const labelCache = globalThis.__courierLabels || (globalThis.__courierLabels = new Map());

async function ownerUid(storeId, order) {
  const ownerId = String(order?.storeId || '');
  const cacheKey = `${storeId}:${ownerId}`;
  const cached = owners.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.uid;
  const db = await getStoreDb(storeId);
  const stores = db.collection('stores');
  let store = null;
  if (ObjectId.isValid(ownerId)) store = await stores.findOne({ _id: new ObjectId(ownerId) }, { projection: { userId: 1 } });
  if (!store && ownerId) store = await stores.findOne({ _id: ownerId }, { projection: { userId: 1 } });
  if (!store) store = await stores.findOne({ status: 'approved' }, { projection: { userId: 1 } });
  const uid = String(store?.userId || '').trim();
  if (!uid) throw fail(`Could not find the ${STORES[storeId].name} store owner.`, 503);
  owners.set(cacheKey, { uid, expiresAt: Date.now() + 30 * 60 * 1000 });
  return uid;
}

const tokenJobs = globalThis.__courierTokenJobs || (globalThis.__courierTokenJobs = new Map());

async function storeToken(storeId, uid, { fresh = false } = {}) {
  const cacheKey = `${storeId}:${uid}`;
  const cached = tokens.get(cacheKey);
  if (!fresh && cached && cached.expiresAt > Date.now()) return cached.token;
  if (!tokenJobs.has(cacheKey)) {
    tokenJobs.set(cacheKey, mintToken(storeId, uid, cacheKey).finally(() => tokenJobs.delete(cacheKey)));
  }
  return tokenJobs.get(cacheKey);
}

async function mintToken(storeId, uid, cacheKey) {
  const apiKey = getStoreEnv(storeId, 'NEXT_PUBLIC_FIREBASE_API_KEY');
  if (!apiKey) throw fail(`${STORES[storeId].name} courier access is missing its Firebase key.`, 503);
  const exchange = async ({ email, key }, offset = 0) => {
    const now = Math.floor((Date.now() + offset) / 1000) - 30;
    const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now,
      exp: now + 3600,
      iss: email,
      sub: email,
      uid,
    }))}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url');
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: `${STORES[storeId].siteUrl}/` },
      body: JSON.stringify({ token: `${unsigned}.${signature}`, returnSecureToken: true }),
      signal: AbortSignal.timeout(15000),
    });
    return { response, data: await response.json().catch(() => ({})) };
  };
  let response;
  let data = {};
  for (const account of serviceAccounts(storeId)) {
    ({ response, data } = await exchange(account, globalThis.__courierClockOffset || 0));
    if (!data.idToken && /INVALID_CUSTOM_TOKEN/.test(data?.error?.message || '')) {
      const offset = Date.parse(response.headers.get('date') || '') - Date.now();
      if (Number.isFinite(offset) && Math.abs(offset) > 20000) {
        globalThis.__courierClockOffset = offset;
        ({ response, data } = await exchange(account, offset));
      }
    }
    if (data.idToken) break;
  }
  if (!response.ok || !data.idToken) {
    throw fail(`Could not connect to the ${STORES[storeId].name} courier service (${data?.error?.message || response.status}).`, 502);
  }
  tokens.set(cacheKey, { token: data.idToken, expiresAt: Date.now() + 45 * 60 * 1000 });
  return data.idToken;
}

async function callStore(storeId, order, route, { method = 'POST', body } = {}) {
  const uid = await ownerUid(storeId, order);
  const send = async (fresh) => fetch(`${STORES[storeId].siteUrl}/api/store/${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${await storeToken(storeId, uid, { fresh })}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json, application/pdf',
      'User-Agent': 'CombinedStoreDashboard/1.0',
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(115000),
  });
  let response;
  try {
    response = await send(false);
    if (response.status === 401) response = await send(true);
  } catch (error) {
    if (error?.status) throw error;
    throw fail(error?.name === 'TimeoutError'
      ? `${STORES[storeId].name} took too long to answer. Refresh this order before trying again.`
      : `Could not reach ${STORES[storeId].name}.`, 504);
  }
  return response;
}

async function readJson(storeId, response) {
  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw fail(`${STORES[storeId].name} returned an unexpected response (HTTP ${response.status}).`, 502);
  }
  if (!response.ok || data?.success === false) {
    const issues = Array.isArray(data?.validationIssues) ? data.validationIssues.map(String) : [];
    const detail = typeof data?.detail === 'string' ? data.detail : '';
    throw fail(data?.error || data?.message || `Courier request failed (HTTP ${response.status}).`, response.ok ? 400 : response.status, {
      code: data?.code || '',
      hint: data?.hint || detail,
      issues,
    });
  }
  return data;
}

async function post(storeId, order, route, body) {
  return readJson(storeId, await callStore(storeId, order, route, { body }));
}

export async function courierConfig(storeId) {
  if (!STORES[storeId]) throw fail('Unknown store');
  const cached = configs.get(storeId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const [waslah, nextdrop] = await Promise.all(['waslah/status', 'nextdrop/status'].map(async (route) => (
    readJson(storeId, await callStore(storeId, null, route, { method: 'GET' }))
  )));
  const value = {
    waslah: Boolean(waslah.configured),
    nextdrop: Boolean(nextdrop.configured),
    waslahCourier: waslah.preferredCourier || 'EMX',
    pickupTime: getStoreEnv(storeId, 'WASLAH_DEFAULT_PICKUP_TIME') || '09:00-21:00',
    pickupVehicle: getStoreEnv(storeId, 'WASLAH_DEFAULT_PICKUP_VEHICLE') || 'motorcycle',
  };
  configs.set(storeId, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}

async function loadOrder(storeId, orderId) {
  if (!STORES[storeId]) throw fail('Unknown store');
  if (!/^[a-f\d]{24}$/i.test(String(orderId || ''))) throw fail('Invalid order id');
  const db = await getStoreDb(storeId);
  const order = await db.collection('orders').findOne({ _id: new ObjectId(orderId) });
  if (!order || order.deletedAt) throw fail('Order not found', 404);
  return order;
}

function pickupInfo(input = {}) {
  const type = input.type === 'dropoff' ? 'dropoff' : 'pickup';
  const date = String(input.pickup_date || '');
  if (type === 'pickup' && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail('Choose a pickup date.');
  return {
    type,
    ...(date ? { pickup_date: date } : {}),
    pickup_time: ['09:00-21:00', '09:00-14:00', '14:00-21:00'].includes(input.pickup_time) ? input.pickup_time : '09:00-21:00',
    pickup_vehicle: ['motorcycle', 'car', 'van'].includes(input.pickup_vehicle) ? input.pickup_vehicle : 'motorcycle',
  };
}

function previewFields(payload) {
  const rows = [];
  const walk = (value, prefix) => {
    if (rows.length >= 40 || value == null || value === '') return;
    if (Array.isArray(value)) {
      if (value.length) rows.push({ label: prefix, value: `${value.length} item${value.length === 1 ? '' : 's'}` });
      return;
    }
    if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (/^sender$|^deleted$|id$|itemization/i.test(key)) continue;
        walk(child, prefix ? `${prefix} ${key}` : key);
      }
      return;
    }
    if (typeof value === 'boolean') return;
    rows.push({ label: prefix.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim(), value: String(value).slice(0, 160) });
  };
  walk(payload, '');
  return rows;
}

export async function runCourierAction({ storeId, orderId, action, courier, confirm, pickup, waslahOrderId, reship }) {
  const order = await loadOrder(storeId, orderId);
  const shipment = shipmentSummary(storeId, order, { full: true });
  const needConfirm = () => {
    if (confirm !== true) throw fail('Please confirm this courier action.');
  };

  if (action === 'preview' || action === 'ship') {
    if (courier !== 'waslah' && courier !== 'nextdrop') throw fail('Choose Next Drop or Waslah.');
    const forceReship = courier === 'nextdrop' && reship === true;
    if (forceReship ? !shipment.canReship : !shipment.canShip) {
      throw fail(shipment.provider && shipment.provider !== 'other'
        ? `This order is already with ${shipment.providerName}.`
        : 'This order cannot be sent to a courier. Check its address and status.');
    }
    const dryRun = action === 'preview';
    if (!dryRun) needConfirm();
    const data = courier === 'waslah'
      ? await post(storeId, order, 'waslah/ship', { orderId, skipPickup: true, dryRun })
      : await post(storeId, order, 'nextdrop/ship', { orderId, dryRun, forceReship });
    if (dryRun) {
      return {
        preview: true,
        fields: previewFields(data.payload),
        issues: Array.isArray(data.validationIssues) ? data.validationIssues.map(String) : [],
      };
    }
    return {
      message: data.message || (courier === 'waslah'
        ? 'Sent to Waslah. Schedule a pickup next to get the EMX airway bill.'
        : `Sent to Next Drop${data.awbNumber ? `. AWB ${data.awbNumber}` : ''}.`),
    };
  }

  if (action === 'link') {
    needConfirm();
    const id = String(waslahOrderId || '').trim();
    if (!/^[a-f0-9]{24}$/i.test(id)) throw fail('Paste the 24-character Waslah order ID from ship.waslah.ae.');
    const data = await post(storeId, order, 'waslah/ship', { orderId, syncOnly: true, waslahOrderId: id, skipPickup: false });
    return { message: data.message || 'Waslah shipment linked.' };
  }

  if (action === 'refresh') {
    if (shipment.provider === 'waslah') {
      const data = await post(storeId, order, 'waslah/sync-status', { orderId, force: true });
      return { message: data.message || 'Tracking updated.' };
    }
    return { message: 'Tracking reloaded.' };
  }

  if (action === 'pickup') {
    needConfirm();
    if (!shipment.canPickup) throw fail('Pickup cannot be scheduled for this order.');
    const data = await post(storeId, order, 'waslah/pickup', { orderId, pickupInfo: pickupInfo(pickup) });
    return { message: data.message || 'Pickup scheduled.' };
  }

  if (action === 'cancel') {
    needConfirm();
    if (!shipment.canCancel) throw fail('This order has no Waslah shipment to cancel.');
    const data = await post(storeId, order, 'waslah/cancel', { orderId });
    return { message: data.message || 'Waslah shipment cancelled.' };
  }

  if (action === 'printed') {
    needConfirm();
    await post(storeId, order, 'waslah/mark-label-printed', { orderIds: [orderId] });
    return { message: 'Airway bill marked as printed.' };
  }

  throw fail('Unknown courier action.');
}

async function waslahPdf(storeId, order, route, options) {
  const response = await callStore(storeId, order, route, options);
  if (!response.ok || !String(response.headers.get('content-type') || '').includes('pdf')) {
    await readJson(storeId, response);
    throw fail('No airway bill was returned.', 502);
  }
  const name = String(response.headers.get('content-disposition') || '').match(/filename="?([^";]+)/)?.[1] || 'airway-bill.pdf';
  return { buffer: Buffer.from(await response.arrayBuffer()), fileName: name };
}

function nextDropPdf(data) {
  const base64 = String(data?.base64 || '').replace(/^data:[^;]+;base64,/i, '');
  if (!base64) throw fail('Next Drop returned an empty airway bill.', 502);
  return { buffer: Buffer.from(base64, 'base64'), fileName: data.fileName || 'nextdrop-airway-bill.pdf' };
}

export async function courierLabel({ storeId, orderIds }) {
  const ids = [...new Set((orderIds || []).map(String))].slice(0, 25);
  if (!ids.length) throw fail('Choose an order.');
  const orders = await Promise.all(ids.map((id) => loadOrder(storeId, id)));
  const provider = shipmentSummary(storeId, orders[0]).provider;
  const ready = orders.filter((order) => {
    const summary = shipmentSummary(storeId, order);
    return summary.provider === provider && summary.labelReady;
  });
  if (!ready.length) throw fail('No airway bill is ready for this order yet.');
  const readyIds = ready.map((order) => String(order._id));
  if (provider === 'nextdrop') {
    if (readyIds.length === 1) {
      const awbNumber = nextDropAwb(ready[0]);
      const key = `${storeId}:${readyIds[0]}:${awbNumber}`;
      const cached = labelCache.get(key);
      if (cached && cached.expiresAt > Date.now()) return cached.value;
      const value = nextDropPdf(await post(storeId, ready[0], 'nextdrop/label', { orderId: readyIds[0], awbNumber }));
      if (labelCache.size >= 300) labelCache.delete(labelCache.keys().next().value);
      labelCache.set(key, { value, expiresAt: Date.now() + 30 * 60 * 1000 });
      return value;
    }
    return nextDropPdf(await post(storeId, ready[0], 'nextdrop/label', { orderIds: readyIds }));
  }
  if (readyIds.length === 1) {
    const cached = String(ready[0].waslah?.labelUrl || '');
    if (shipmentSummary(storeId, ready[0]).labelCount > 0 && /^https:\/\//.test(cached) && /\/uploads\/emx-carrier-/i.test(cached)) {
      const key = cached.includes('hamody-uploads.s3') ? cached.split('.amazonaws.com/')[1] : '';
      const response = await fetch(key ? `https://www.hamody.com/api/media/${key}` : cached, { signal: AbortSignal.timeout(20000) }).catch(() => null);
      const buffer = response?.ok ? Buffer.from(await response.arrayBuffer()) : null;
      if (buffer && buffer.length >= 8000 && buffer.subarray(0, 4).toString() === '%PDF') {
        return { buffer, fileName: `emx-carrier-label-${shipmentSummary(storeId, ready[0]).awb || readyIds[0]}.pdf` };
      }
    }
    return waslahPdf(storeId, ready[0], `waslah/carrier-label?orderId=${readyIds[0]}`, { method: 'GET' });
  }
  return waslahPdf(storeId, ready[0], 'waslah/carrier-label', { body: { orderIds: readyIds } });
}

export async function courierLabels(items) {
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(items) ? items : []) {
    const storeId = String(item?.storeId || '');
    const orderId = String(item?.orderId || '');
    const key = `${storeId}:${orderId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ storeId, orderId });
  }
  if (!list.length) throw fail('Choose an order.');
  if (list.length > 200) throw fail('Download at most 200 airway bills at a time.');

  const results = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const index = cursor++;
      const { storeId, orderId } = list[index];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const { buffer } = await courierLabel({ storeId, orderIds: [orderId] });
          results[index] = { doc: await PDFDocument.load(buffer, { ignoreEncryption: true }) };
          break;
        } catch (error) {
          results[index] = { error: error?.message || 'Could not load the airway bill' };
          if (!String(error?.message || '').startsWith('Could not reach')) break;
          const order = await loadOrder(storeId, orderId).catch(() => null);
          if (!order || shipmentSummary(storeId, order).provider !== 'nextdrop') break;
          await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));

  const merged = await PDFDocument.create();
  const included = [];
  const missing = [];
  for (const [index, result] of results.entries()) {
    if (result.doc) {
      const pages = await merged.copyPages(result.doc, result.doc.getPageIndices());
      pages.forEach((page) => merged.addPage(page));
      included.push(list[index]);
    } else {
      missing.push({ ...list[index], error: result.error });
    }
  }
  if (!included.length) throw fail(missing[0]?.error || 'No airway bills are ready yet.', 502);
  const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
  return {
    buffer: Buffer.from(await merged.save()),
    fileName: `airway-bills-${included.length}-${day}.pdf`,
    included,
    missing,
  };
}
