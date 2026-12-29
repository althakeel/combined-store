import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { findWarehouseOrder, findWarehouseOrderById, dubaiDayEnd, dubaiDayStart, RETURN_CLONE_FILTER } from '@/lib/warehouseLookup';
import { formatWarehousePacking, serializeWarehouseOrderHydrated, serializeWarehouseOrdersHydrated } from '@/lib/warehouseSerialize';
import { sendPackedWaitingEmail, customerEmail } from '@/lib/warehouseMail';

export const WAREHOUSE_PACKED_STATUS = 'WAITING_FOR_PICKUP';

const BLOCKED_PACK_STATUSES = new Set([
  'CANCELLED',
  'DELIVERED',
  'RETURNED',
  'RETURN',
  'RTO',
  'RETURN_INITIATED',
  'RETURN_APPROVED',
  'RETURN_REQUESTED',
]);

async function appendLog(storeId, orderId, entry) {
  const db = await getStoreDb(storeId);
  await db.collection('orders').updateOne(
    { _id: new ObjectId(String(orderId)) },
    {
      $push: {
        communicationLog: {
          channel: entry.channel || 'system',
          template: String(entry.template || 'general'),
          label: String(entry.label || entry.template || 'Notification'),
          status: entry.status || 'sent',
          recipient: String(entry.recipient || ''),
          sentByUid: entry.sentByUid || null,
          sentByName: entry.sentByName || 'System',
          details: String(entry.details || ''),
          sentAt: new Date(),
        },
      },
    },
  );
}

async function resolvePackOrder(storeId, { orderId, q }) {
  if (orderId) {
    const found = await findWarehouseOrderById(storeId, orderId);
    if (found.order) return found;
    if (found.wrongStore) return found;
  }
  if (q) return findWarehouseOrder(storeId, q);
  return { order: null, wrongStore: false };
}

async function sendPackedEmail(storeId, order, actor, { resend = false } = {}) {
  if (!resend && order.warehousePacking?.emailSentAt) {
    return { emailSent: false, emailError: null, emailSkipped: true };
  }
  const outcome = await sendPackedWaitingEmail(storeId, order);
  const db = await getStoreDb(storeId);
  if (outcome.sent) {
    await db.collection('orders').updateOne(
      { _id: order._id },
      { $set: { 'warehousePacking.emailSentAt': new Date(), 'statusEmailSentAt.WAITING_FOR_PICKUP': new Date() } },
    );
  }
  await appendLog(storeId, order._id, {
    channel: 'email',
    template: 'status_WAITING_FOR_PICKUP',
    label: 'Packed — waiting for pickup email',
    status: outcome.sent ? 'sent' : 'failed',
    recipient: outcome.recipient || customerEmail(order),
    sentByUid: actor.uid,
    sentByName: actor.name,
    details: outcome.sent ? 'Customer notified: order packed and waiting for pickup' : (outcome.error || 'Email failed'),
  }).catch(() => {});
  return { emailSent: outcome.sent, emailError: outcome.error, emailSkipped: false };
}

export async function packWarehouseOrder({ storeId, orderId = '', q = '', notes = '', actor = {}, force = false, resendEmail = false }) {
  const found = await resolvePackOrder(storeId, { orderId, q });
  if (found.wrongStore) {
    return { ok: false, status: 404, error: 'Order found but belongs to another store for this login', code: 'WRONG_STORE' };
  }
  if (!found.order) return { ok: false, status: 404, error: 'Order not found' };

  const db = await getStoreDb(storeId);
  let order = found.order;

  if (order.warehousePacking?.packed === true && !force) {
    const shouldResend = resendEmail || !order.warehousePacking?.emailSentAt;
    let emailSent = false;
    let emailError = null;
    if (shouldResend) {
      const emailOutcome = await sendPackedEmail(storeId, order, actor, { resend: true });
      emailSent = emailOutcome.emailSent;
      emailError = emailOutcome.emailError;
      order = await db.collection('orders').findOne({ _id: order._id });
    }
    return {
      ok: true,
      alreadyPacked: true,
      statusChanged: false,
      emailSent,
      emailError,
      order: await serializeWarehouseOrderHydrated(storeId, order),
      warehousePacking: formatWarehousePacking(order),
      message: emailSent
        ? 'Order already packed — packed email sent to customer'
        : (emailError ? `Order already packed — email not sent: ${emailError}` : 'Order is already packed'),
    };
  }

  const previousStatus = String(order.status || '').toUpperCase();
  if (BLOCKED_PACK_STATUSES.has(previousStatus)) {
    return {
      ok: false,
      status: 400,
      error: `Cannot pack an order with status ${previousStatus}`,
      order: await serializeWarehouseOrderHydrated(storeId, order),
    };
  }

  const packedAt = new Date();
  const warehousePacking = {
    ...(order.warehousePacking || {}),
    packed: true,
    packedAt,
    packedByUid: String(actor.uid || '').trim() || null,
    packedByName: String(actor.name || actor.email || 'Warehouse staff').trim(),
    packedByEmail: String(actor.email || '').trim() || null,
    previousStatus: previousStatus || null,
    notes: String(notes || '').trim() || null,
    emailSentAt: (force || resendEmail) ? null : (order.warehousePacking?.emailSentAt || null),
  };

  await db.collection('orders').updateOne(
    { _id: order._id },
    { $set: { warehousePacking, status: WAREHOUSE_PACKED_STATUS, updatedAt: packedAt } },
  );
  order = await db.collection('orders').findOne({ _id: order._id });
  const emailOutcome = await sendPackedEmail(storeId, order, actor, {
    resend: force || resendEmail || !order.warehousePacking?.emailSentAt,
  });
  order = await db.collection('orders').findOne({ _id: order._id });

  return {
    ok: true,
    alreadyPacked: false,
    statusChanged: previousStatus !== WAREHOUSE_PACKED_STATUS,
    previousStatus,
    status: order.status,
    emailSent: emailOutcome.emailSent,
    emailError: emailOutcome.emailError,
    order: await serializeWarehouseOrderHydrated(storeId, order),
    warehousePacking: formatWarehousePacking(order),
    message: emailOutcome.emailSent
      ? (previousStatus !== WAREHOUSE_PACKED_STATUS
        ? 'Order packed — customer emailed (waiting for pickup)'
        : 'Order packed — customer emailed')
      : (previousStatus !== WAREHOUSE_PACKED_STATUS
        ? 'Order packed and set to Awaiting Pickup'
        : 'Order packed'),
  };
}

export async function listPackedWarehouseOrders({ storeId, mongoStoreId, page = 1, limit = 100, fromDate = '', toDate = '' }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 100));
  const filter = {
    deletedAt: null,
    storeId: String(mongoStoreId),
    'warehousePacking.packed': true,
    ...RETURN_CLONE_FILTER,
  };
  const packedAt = {};
  if (fromDate) {
    const from = dubaiDayStart(fromDate);
    if (!from) return { error: 'fromDate must be YYYY-MM-DD', status: 400 };
    packedAt.$gte = from;
  }
  if (toDate) {
    const to = dubaiDayEnd(toDate);
    if (!to) return { error: 'toDate must be YYYY-MM-DD', status: 400 };
    packedAt.$lte = to;
  }
  if (Object.keys(packedAt).length) filter['warehousePacking.packedAt'] = packedAt;

  const db = await getStoreDb(storeId);
  const orders = db.collection('orders');
  const [total, rows] = await Promise.all([
    orders.countDocuments(filter),
    orders.find(filter).sort({ 'warehousePacking.packedAt': -1, createdAt: -1 }).skip((pageNum - 1) * pageSize).limit(pageSize).toArray(),
  ]);
  return {
    page: pageNum,
    limit: pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    orders: await serializeWarehouseOrdersHydrated(storeId, rows),
  };
}

export async function listReturnedWarehouseOrders({ storeId, mongoStoreId, page = 1, limit = 50, fromDate = '', toDate = '' }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 50));
  const filter = {
    deletedAt: null,
    storeId: String(mongoStoreId),
    'warehouseReturn.collected': true,
    status: { $in: ['RETURNED', 'RTO'] },
  };
  const collectedAt = {};
  if (fromDate) {
    const from = dubaiDayStart(fromDate);
    if (!from) return { error: 'fromDate must be YYYY-MM-DD', status: 400 };
    collectedAt.$gte = from;
  }
  if (toDate) {
    const to = dubaiDayEnd(toDate);
    if (!to) return { error: 'toDate must be YYYY-MM-DD', status: 400 };
    collectedAt.$lte = to;
  }
  if (Object.keys(collectedAt).length) filter['warehouseReturn.collectedAt'] = collectedAt;

  const db = await getStoreDb(storeId);
  const orders = db.collection('orders');
  const [total, rows] = await Promise.all([
    orders.countDocuments(filter),
    orders.find(filter).sort({ 'warehouseReturn.collectedAt': -1, updatedAt: -1 }).skip((pageNum - 1) * pageSize).limit(pageSize).toArray(),
  ]);
  return {
    page: pageNum,
    limit: pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    orders: await serializeWarehouseOrdersHydrated(storeId, rows),
  };
}
