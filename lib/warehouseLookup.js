import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORE_IDS } from '@/lib/stores';
import { mongoStoreId } from '@/lib/warehouseAuth';
import { getMember } from '@/lib/team';

function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function looksLikeEmxTrackingNumber(value = '') {
  const text = String(value || '').trim();
  if (!text) return false;
  if (/^https?:\/\//i.test(text)) return false;
  if (/^[a-fA-F0-9]{24}$/.test(text)) return false;
  if (/^S1920-/i.test(text)) return false;
  if (/^62\d{10,14}$/.test(text)) return false;
  if (/^1000\d{9,12}$/.test(text)) return true;
  return /^\d{10,16}$/.test(text) && !/^62\d+$/.test(text);
}

export function getEmxTrackingNumber(order = {}) {
  const candidates = [
    order?.waslah?.emxTrackingNumber,
    order?.waslah?.trackingNumber,
    order?.trackingId,
    order?.awb,
    order?.airwayBillNo,
    order?.waslah?.waslahTrackingNumber,
  ];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (looksLikeEmxTrackingNumber(value) && /^1000/.test(value)) return value;
  }
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (looksLikeEmxTrackingNumber(value)) return value;
  }
  return '';
}

export function getReturnEmxTrackingNumber(order = {}) {
  const value = String(order?.waslahReturn?.trackingNumber || '').trim();
  if (looksLikeEmxTrackingNumber(value)) return value;
  if (value && !/^62\d{10,14}$/.test(value) && !/^[a-fA-F0-9]{24}$/.test(value)) return value;
  return '';
}

export function resolveTrackingLookupTarget(order = {}, identifier = '') {
  const raw = String(identifier || '').trim();
  if (!raw) {
    const returnAwb = getReturnEmxTrackingNumber(order);
    const status = String(order?.status || '').toUpperCase();
    if (returnAwb && ['RETURN', 'RETURNED', 'RTO'].includes(status)) {
      return { awb: returnAwb, kind: 'return' };
    }
    const outbound = getEmxTrackingNumber(order);
    return outbound ? { awb: outbound, kind: 'outbound' } : { awb: '', kind: 'outbound' };
  }

  const digits = raw.replace(/\D/g, '');
  const returnCandidates = [
    order?.waslahReturn?.trackingNumber,
    order?.waslahReturn?.reference,
    order?.waslahReturn?.orderId,
  ].map((value) => String(value || '').trim()).filter(Boolean);

  for (const candidate of returnCandidates) {
    if (candidate === raw || (digits && candidate.replace(/\D/g, '') === digits)) {
      return { awb: getReturnEmxTrackingNumber(order) || raw, kind: 'return' };
    }
  }
  return { awb: raw, kind: 'outbound' };
}

export function normalizeWarehouseScanCandidates(raw = '') {
  const input = String(raw || '').trim();
  if (!input) return [];
  const out = [];
  const push = (value) => {
    const text = String(value || '').trim();
    if (text && !out.includes(text)) out.push(text);
  };

  push(input);
  const urlAwb = input.match(/trackingnumber=([0-9]{10,16})/i)?.[1];
  if (urlAwb) push(urlAwb);
  const queryAwb = input.match(/[?&]awb=([0-9]{10,16})/i)?.[1];
  if (queryAwb) push(queryAwb);

  const digits = input.replace(/\D/g, '');
  if (digits) {
    push(digits);
    if (/^0+1000\d+$/.test(digits)) push(digits.replace(/^0+/, ''));
    if (/^(00|01)(1000\d{9,12})$/.test(digits)) push(digits.replace(/^(00|01)/, ''));
    const embeddedEmx = digits.match(/1000\d{6,12}/)?.[0];
    if (embeddedEmx) push(embeddedEmx);
  }

  const ref = input.match(/S1920-\d+/i)?.[0];
  if (ref) push(ref.toUpperCase());
  const hamodyRef = input.match(/HAMODY-\d+/i)?.[0];
  if (hamodyRef) push(hamodyRef.toUpperCase());

  const returnId = input.toUpperCase().match(/RET-[A-Z0-9]+-\d+/)?.[0];
  if (returnId) push(returnId);

  const orderNo = input.match(/(?:S1920|HAMODY)-(\d+)/i)?.[1];
  if (orderNo) push(orderNo);

  const rp = input.match(/\b\d{4,}-RP\b/i)?.[0];
  if (rp) push(rp.toUpperCase());

  return out;
}

function trackingClauses(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  const digits = text.replace(/\D/g, '');
  const clauses = [
    { 'waslah.emxTrackingNumber': text },
    { trackingId: text },
    { 'nextdrop.awbNumber': text },
    { 'nextdrop.reference': text },
    { 'waslah.trackingNumber': text },
    { 'waslah.waslahTrackingNumber': text },
    { 'waslahReturn.trackingNumber': text },
    { 'waslahReturn.reference': text },
    { 'waslahReturn.orderId': text },
    { awb: text },
    { airwayBillNo: text },
    { 'waslah.reference': text },
    { 'waslah.reference': text.replace(/^S1920-/i, '') },
    { 'waslah.orderId': text },
  ];
  if (digits && digits !== text) {
    clauses.push(
      { 'waslah.emxTrackingNumber': digits },
      { trackingId: digits },
      { 'nextdrop.awbNumber': digits },
      { 'nextdrop.reference': digits },
      { 'waslah.trackingNumber': digits },
      { 'waslah.waslahTrackingNumber': digits },
      { 'waslahReturn.trackingNumber': digits },
      { 'waslahReturn.reference': digits },
      { awb: digits },
      { airwayBillNo: digits },
    );
  }
  if (digits.length >= 10) {
    const exactDigits = new RegExp(`^${escapeRegex(digits)}$`);
    clauses.push(
      { 'waslah.emxTrackingNumber': exactDigits },
      { trackingId: exactDigits },
      { 'nextdrop.awbNumber': exactDigits },
      { 'waslah.trackingNumber': exactDigits },
      { 'waslahReturn.trackingNumber': exactDigits },
      { awb: exactDigits },
      { airwayBillNo: exactDigits },
    );
  }
  return clauses;
}

async function findInStore(storeId, identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) return null;
  const db = await getStoreDb(storeId);
  const orders = db.collection('orders');
  const storeFilter = { deletedAt: null };
  const candidates = normalizeWarehouseScanCandidates(raw);

  const retMatch = raw.toUpperCase().match(/RET-[A-Z0-9]+-\d+/);
  if (retMatch) {
    const caseDoc = await db.collection('returnrequests').findOne({ returnNumber: retMatch[0] });
    const pickupId = caseDoc?.returnPickupOrderId || caseDoc?.orderId;
    if (pickupId && ObjectId.isValid(String(pickupId))) {
      const pickup = await orders.findOne({ _id: new ObjectId(String(pickupId)), ...storeFilter });
      if (pickup) return pickup;
    }
    if (caseDoc?.orderId && ObjectId.isValid(String(caseDoc.orderId))) {
      const source = await orders.findOne({ _id: new ObjectId(String(caseDoc.orderId)), ...storeFilter });
      if (source) return source;
    }
  }

  for (const value of candidates) {
    const clauses = trackingClauses(value);
    if (clauses.length) {
      const found = await orders.findOne({ ...storeFilter, $or: clauses }, { sort: { createdAt: -1 } });
      if (found) return found;
    }

    if (/^[a-fA-F0-9]{24}$/.test(value) && ObjectId.isValid(value)) {
      const byWaslah = await orders.findOne({ ...storeFilter, 'waslah.orderId': value });
      if (byWaslah) return byWaslah;
      const byId = await orders.findOne({ _id: new ObjectId(value), ...storeFilter });
      if (byId) return byId;
    }

    if (/^\d+$/.test(value)) {
      const asNumber = Number(value);
      if (Number.isFinite(asNumber)) {
        const byNumber = await orders.findOne({
          ...storeFilter,
          $or: [{ shortOrderNumber: asNumber }, { shortOrderNumber: value }],
        });
        if (byNumber) return byNumber;
      }
    }

    if (/^(S1920|HAMODY)-\d+/i.test(value)) {
      const orderNo = String(value).replace(/^(S1920|HAMODY)-/i, '');
      const byRef = await orders.findOne({
        ...storeFilter,
        $or: [
          { 'waslah.reference': value },
          { 'waslah.reference': { $regex: `^${escapeRegex(value)}$`, $options: 'i' } },
          { 'waslah.reference': orderNo },
          { 'nextdrop.reference': value },
          { 'nextdrop.reference': { $regex: `^${escapeRegex(value)}$`, $options: 'i' } },
          { 'nextdrop.reference': orderNo },
          { shortOrderNumber: Number(orderNo) },
          { shortOrderNumber: orderNo },
        ],
      });
      if (byRef) return byRef;
    }

    if (/-RP$/i.test(value)) {
      const byRp = await orders.findOne({
        ...storeFilter,
        $or: [
          { 'waslahReturn.reference': value },
          { 'waslahReturn.reference': { $regex: `^${escapeRegex(value)}$`, $options: 'i' } },
        ],
      });
      if (byRp) return byRp;
    }
  }

  return null;
}

export async function findWarehouseOrder(storeId, identifier) {
  const order = await findInStore(storeId, identifier);
  if (order) return { order, wrongStore: false };
  for (const other of STORE_IDS) {
    if (other === storeId) continue;
    const foreign = await findInStore(other, identifier);
    if (foreign) return { order: null, wrongStore: true, otherStore: other };
  }
  return { order: null, wrongStore: false };
}

export async function teamCanUseBothStores(context) {
  if (context?.authType !== 'seller') return false;
  const email = String(context?.actor?.email || '').trim().toLowerCase();
  if (!email) return false;
  const member = await getMember(email);
  return Boolean(member && member.status !== 'disabled');
}

export async function findWarehouseOrderForContext(context, identifier) {
  const found = await findWarehouseOrder(context.storeId, identifier);
  if (found.order || !found.wrongStore || !found.otherStore) {
    return { ...found, storeId: context.storeId };
  }
  if (!(await teamCanUseBothStores(context))) {
    return { ...found, storeId: context.storeId };
  }
  const other = await findWarehouseOrder(found.otherStore, identifier);
  if (other.order) return { order: other.order, wrongStore: false, storeId: found.otherStore };
  return { order: null, wrongStore: false, storeId: context.storeId };
}

export async function findWarehouseOrderByIdForContext(context, orderId) {
  const found = await findWarehouseOrderById(context.storeId, orderId);
  if (found.order || !found.wrongStore) return { ...found, storeId: context.storeId };
  if (!(await teamCanUseBothStores(context))) return { ...found, storeId: context.storeId };
  for (const other of STORE_IDS) {
    if (other === context.storeId) continue;
    const otherFound = await findWarehouseOrderById(other, orderId);
    if (otherFound.order) return { order: otherFound.order, wrongStore: false, storeId: other };
  }
  return { order: null, wrongStore: false, storeId: context.storeId };
}

export async function resolveWarehouseStoreForContext(context, { orderId = '', q = '' } = {}) {
  if (orderId) {
    const byId = await findWarehouseOrderByIdForContext(context, orderId);
    if (byId.order || byId.wrongStore) return byId;
  }
  if (q) return findWarehouseOrderForContext(context, q);
  return { order: null, wrongStore: false, storeId: context.storeId };
}

export async function findWarehouseOrderById(storeId, orderId) {
  const id = String(orderId || '').trim();
  if (!ObjectId.isValid(id)) return { order: null, wrongStore: false };
  const db = await getStoreDb(storeId);
  const order = await db.collection('orders').findOne({ _id: new ObjectId(id), deletedAt: null });
  if (order) return { order, wrongStore: false };
  for (const other of STORE_IDS) {
    if (other === storeId) continue;
    const otherDb = await getStoreDb(other);
    const foreign = await otherDb.collection('orders').findOne({ _id: new ObjectId(id), deletedAt: null });
    if (foreign) return { order: null, wrongStore: true };
  }
  return { order: null, wrongStore: false };
}

export async function reloadWarehouseOrder(storeId, orderId) {
  const db = await getStoreDb(storeId);
  if (!ObjectId.isValid(String(orderId))) return null;
  return db.collection('orders').findOne({ _id: new ObjectId(String(orderId)), deletedAt: null });
}

export function notFoundPayload(q, wrongStore = false) {
  if (wrongStore) {
    return {
      error: 'Order found but belongs to another store for this login',
      q,
      code: 'WRONG_STORE',
    };
  }
  return { error: 'Order not found', q };
}

export function dubaiDayStart(dateKey = '') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  return new Date(`${dateKey}T00:00:00+04:00`);
}

export function dubaiDayEnd(dateKey = '') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  return new Date(`${dateKey}T23:59:59.999+04:00`);
}

export function dubaiTodayKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export const RETURN_CLONE_FILTER = {
  $nor: [
    { fulfillmentKind: 'RETURN' },
    { 'attribution.utmMedium': 'return_order' },
    {
      sourceOrderId: { $exists: true, $nin: [null, ''] },
      fulfillmentKind: { $ne: 'REPLACEMENT' },
    },
  ],
};

export async function scopedOrderFilter(storeId) {
  return {
    deletedAt: null,
    storeId: await mongoStoreId(storeId),
  };
}
