import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { mirrorStockToOtherStore } from '@/lib/crossStoreStock';
import {
  findWarehouseOrder,
  findWarehouseOrderById,
  resolveTrackingLookupTarget,
} from '@/lib/warehouseLookup';
import {
  formatWarehouseReturn,
  serializeWarehouseOrderHydrated,
} from '@/lib/warehouseSerialize';

const CUSTOMER_RETURN_STATUSES = new Set([
  'DELIVERED',
  'RETURN',
  'RETURNED',
  'RETURN_REQUESTED',
  'RETURN_INITIATED',
  'RETURN_APPROVED',
  'REPLACEMENT',
]);

function normalizeOutcome(value = '') {
  const key = String(value || '').trim().toUpperCase();
  if (key === 'RTO' || key === 'RETURN_TO_ORIGIN' || key === 'NOT_COLLECTED') return 'RTO';
  if (['RETURNED', 'RETURN', 'CUSTOMER_RETURN', 'RETURN_COLLECTED', 'RETURN_NEEDED'].includes(key)) return 'RETURNED';
  return '';
}

export function resolveWarehouseReturnStatus(order = {}, requestedType = '') {
  const explicit = normalizeOutcome(requestedType);
  if (explicit) return explicit;
  const status = String(order?.status || '').toUpperCase();
  const courier = String(order?.waslah?.appStatus || order?.waslah?.carrierStatus || '').toUpperCase();
  if (status === 'RTO' || courier === 'RTO') return 'RTO';
  if (CUSTOMER_RETURN_STATUSES.has(status) || courier === 'DELIVERED' || courier === 'RETURN') return 'RETURNED';
  return 'RTO';
}

export function warehouseReturnStatusLabel(status = '') {
  return String(status).toUpperCase() === 'RTO' ? 'RTO' : 'Returned';
}

function itemProductId(item) {
  const value = item?.productId;
  if (!value) return '';
  if (typeof value === 'object') {
    if (typeof value.toHexString === 'function') return value.toHexString();
    if (value._id) return itemProductId({ productId: value._id });
  }
  const text = String(value);
  return text === '[object Object]' ? '' : text;
}

function orderItems(order) {
  if (Array.isArray(order?.orderItems) && order.orderItems.length) return order.orderItems;
  if (Array.isArray(order?.items) && order.items.length) return order.items;
  return [];
}

export function buildReturnedProductsFromOrder(order = {}, { itemIndexes = null } = {}) {
  const indexFilter = Array.isArray(itemIndexes) && itemIndexes.length
    ? new Set(itemIndexes.map((value) => Number(value)).filter((value) => Number.isFinite(value)))
    : null;
  return orderItems(order).flatMap((item, index) => {
    if (indexFilter && !indexFilter.has(index)) return [];
    const productId = itemProductId(item);
    if (!productId) return [];
    return [{
      itemIndex: index,
      productId,
      productName: String(item?.name || item?.productName || '').trim() || null,
      sku: String(item?.sku || '').trim() || null,
      quantity: Math.max(1, Number(item?.quantity || 1)),
      variantOptions: item?.variantOptions || null,
    }];
  });
}

function matchVariantIndex(product, item) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return -1;
  const sku = String(item?.sku || '').trim().toLowerCase();
  if (sku) {
    const bySku = variants.findIndex((variant) => String(variant?.sku || '').trim().toLowerCase() === sku);
    if (bySku >= 0) return bySku;
  }
  const options = item?.variantOptions;
  if (options && typeof options === 'object') {
    const byOptions = variants.findIndex((variant) => {
      const current = variant?.options || {};
      return Object.entries(options).every(([key, value]) => String(current[key] || '') === String(value || ''));
    });
    if (byOptions >= 0) return byOptions;
  }
  return variants.length === 1 ? 0 : -1;
}

async function restockOrder(storeId, order, itemIndexes) {
  const db = await getStoreDb(storeId);
  const products = db.collection('products');
  const lines = [];
  let unitCount = 0;
  const indexFilter = Array.isArray(itemIndexes) && itemIndexes.length
    ? new Set(itemIndexes.map((value) => Number(value)).filter((value) => Number.isFinite(value)))
    : null;

  for (const [index, item] of orderItems(order).entries()) {
    if (indexFilter && !indexFilter.has(index)) continue;
    const productId = itemProductId(item);
    if (!productId || !ObjectId.isValid(productId)) continue;
    const quantity = Math.max(1, Number(item?.quantity || 1));
    const product = await products.findOne({ _id: new ObjectId(productId) });
    if (!product) continue;

    if (product.hasVariants && Array.isArray(product.variants) && product.variants.length) {
      const variantIndex = matchVariantIndex(product, item);
      if (variantIndex < 0) continue;
      const current = Math.max(0, Number(product.variants[variantIndex]?.stock ?? 0));
      product.variants[variantIndex].stock = current + quantity;
      const stockQuantity = product.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant?.stock ?? 0)), 0);
      await products.updateOne(
        { _id: product._id },
        {
          $set: {
            variants: product.variants,
            stockQuantity,
            inStock: product.variants.some((variant) => Number(variant?.stock ?? 0) > 0),
            stockUpdatedAt: new Date(),
          },
        },
      );
    } else {
      const current = Math.max(0, Number(product.stockQuantity ?? 0));
      await products.updateOne(
        { _id: product._id },
        { $set: { stockQuantity: current + quantity, inStock: true, stockUpdatedAt: new Date() } },
      );
    }

    await mirrorStockToOtherStore(storeId, productId).catch(() => {});
    unitCount += quantity;
    lines.push({
      productId,
      productName: product.name || item?.name || '',
      sku: item?.sku || product.sku || '',
      quantity,
      variantOptions: item?.variantOptions || null,
    });
  }

  return {
    restocked: lines.length > 0,
    skipped: lines.length === 0,
    reason: lines.length ? null : 'nothing_to_restock',
    lines,
    productCount: new Set(lines.map((line) => line.productId)).size,
    unitCount,
  };
}

async function loadReturnCase(storeId, q, order) {
  const db = await getStoreDb(storeId);
  const raw = String(q || '').trim();
  const ret = raw.toUpperCase().match(/RET-[A-Z0-9]+-\d+/)?.[0];
  const query = ret
    ? { returnNumber: ret }
    : { $or: [{ orderId: String(order?._id || '') }, { returnPickupOrderId: String(order?._id || '') }] };
  const doc = await db.collection('returnrequests').findOne(query);
  if (!doc) return null;
  return {
    returnNumber: doc.returnNumber || null,
    status: doc.status || null,
    type: doc.type || 'RETURN',
    items: (doc.items || []).map((item) => ({
      productId: String(item.productId || '').trim() || null,
      productName: item.productName || null,
      sku: item.sku || null,
      quantity: Number(item.quantity || 0),
    })),
    workflowStatus: doc.status || null,
  };
}

async function resolveOrder(storeId, { orderId, q }) {
  if (orderId) {
    const byId = await findWarehouseOrderById(storeId, orderId);
    if (byId.order || byId.wrongStore) return byId;
  }
  if (q) return findWarehouseOrder(storeId, q);
  return { order: null, wrongStore: false };
}

export async function lookupWarehouseReturnScan({ storeId, q = '', orderId = '' }) {
  const query = String(q || '').trim();
  const id = String(orderId || '').trim();
  if (!query && !id) return { ok: false, status: 400, error: 'q or orderId is required' };
  const found = await resolveOrder(storeId, { orderId: id, q: query });
  if (found.wrongStore) {
    return { ok: false, status: 404, error: 'Order found but belongs to another store for this login', q: query || id, code: 'WRONG_STORE' };
  }
  if (!found.order) return { ok: false, status: 404, error: 'Order not found', q: query || id };

  const order = found.order;
  const matched = resolveTrackingLookupTarget(order, query);
  return {
    ok: true,
    mode: 'lookup',
    q: query || id,
    matchedTrackingKind: matched.kind || 'outbound',
    matchedTrackingNumber: matched.awb || query || id,
    canCollect: order.warehouseReturn?.collected !== true || String(order.status || '').toUpperCase() !== 'RETURNED',
    alreadyCollected: order.warehouseReturn?.collected === true,
    status: String(order.status || '').toUpperCase(),
    statusLabel: warehouseReturnStatusLabel(order.status),
    returnCase: await loadReturnCase(storeId, query || id, order),
    returnCollected: formatWarehouseReturn(order),
    returnedProducts: buildReturnedProductsFromOrder(order),
    order: await serializeWarehouseOrderHydrated(storeId, order),
  };
}

export async function collectWarehouseReturnScan({
  storeId,
  q = '',
  orderId = '',
  type = '',
  notes = '',
  restock = true,
  force = false,
  itemIndexes = null,
  actor = {},
}) {
  const found = await resolveOrder(storeId, { orderId, q });
  if (found.wrongStore) {
    return { ok: false, status: 404, error: 'Order found but belongs to another store for this login', q: q || orderId, code: 'WRONG_STORE' };
  }
  if (!found.order) return { ok: false, status: 404, error: 'Order not found', q: q || orderId };

  const order = found.order;
  const previousStatus = String(order.status || '').toUpperCase();
  if (previousStatus === 'CANCELLED') {
    return { ok: false, status: 409, error: 'Cannot collect a return for a cancelled order', q: q || orderId };
  }

  const nextStatus = resolveWarehouseReturnStatus(order, type);
  const alreadyCollected = order.warehouseReturn?.collected === true;
  const alreadyRestocked = Boolean(order.warehouseReturn?.stockRestockedAt);

  if (alreadyCollected && previousStatus === nextStatus && alreadyRestocked && !force) {
    return {
      ok: true,
      mode: 'collect',
      message: 'Return collected',
      appMessage: 'Return collected',
      alreadyCollected: true,
      statusChanged: false,
      previousStatus,
      status: nextStatus,
      statusLabel: warehouseReturnStatusLabel(nextStatus),
      returnCollected: formatWarehouseReturn(order),
      returnCase: await loadReturnCase(storeId, q || orderId, order),
      returnedProducts: buildReturnedProductsFromOrder(order, { itemIndexes }),
      stockRestock: {
        restocked: false,
        skipped: true,
        reason: 'already_restocked',
        lines: order.warehouseReturn?.stockRestock?.lines || [],
        productCount: order.warehouseReturn?.stockRestock?.productCount || 0,
        unitCount: order.warehouseReturn?.stockRestock?.unitCount || 0,
      },
      order: await serializeWarehouseOrderHydrated(storeId, order),
    };
  }

  const now = new Date();
  let stockRestock = {
    restocked: false,
    skipped: true,
    reason: restock === false ? 'disabled' : (alreadyRestocked && !force ? 'already_restocked' : null),
    lines: order.warehouseReturn?.stockRestock?.lines || [],
    productCount: order.warehouseReturn?.stockRestock?.productCount || 0,
    unitCount: order.warehouseReturn?.stockRestock?.unitCount || 0,
  };
  if (restock !== false && (!alreadyRestocked || force)) {
    stockRestock = await restockOrder(storeId, order, itemIndexes);
  }

  const warehouseReturn = {
    ...(order.warehouseReturn || {}),
    collected: true,
    collectedAt: alreadyCollected ? (order.warehouseReturn?.collectedAt || now) : now,
    collectedByUid: String(actor.uid || '').trim() || null,
    collectedByName: String(actor.name || actor.email || 'Warehouse app').trim(),
    collectedByEmail: String(actor.email || '').trim() || null,
    previousStatus,
    status: nextStatus,
    notes: notes || order.warehouseReturn?.notes || null,
    scan: String(q || orderId || '').trim() || null,
    stockRestockedAt: stockRestock.restocked ? now : (order.warehouseReturn?.stockRestockedAt || null),
    stockRestock: stockRestock.restocked
      ? { productCount: stockRestock.productCount, unitCount: stockRestock.unitCount, lines: stockRestock.lines, at: now }
      : (order.warehouseReturn?.stockRestock || null),
  };

  const db = await getStoreDb(storeId);
  await db.collection('orders').updateOne(
    { _id: order._id },
    {
      $set: {
        status: nextStatus,
        warehouseReturn,
        updatedAt: now,
        ...(stockRestock.restocked ? { fulfillmentStockReservedAt: null, fulfillmentStockReservationId: null } : {}),
      },
      $push: {
        communicationLog: {
          channel: 'system',
          template: 'warehouse_return_collected',
          label: 'Return collected',
          status: 'sent',
          recipient: '',
          sentByUid: warehouseReturn.collectedByUid,
          sentByName: warehouseReturn.collectedByName,
          details: `Warehouse scan marked order ${warehouseReturnStatusLabel(nextStatus)} (${previousStatus} → ${nextStatus})`,
          sentAt: now,
        },
      },
    },
  );

  const saved = await db.collection('orders').findOne({ _id: order._id });
  const returnedProducts = stockRestock.lines?.length
    ? stockRestock.lines.map((line) => ({
      productId: line.productId,
      productName: line.productName,
      sku: line.sku,
      quantity: line.quantity,
      variantOptions: line.variantOptions,
    }))
    : buildReturnedProductsFromOrder(saved, { itemIndexes });

  return {
    ok: true,
    mode: 'collect',
    message: 'Return collected',
    appMessage: 'Return collected',
    alreadyCollected,
    statusChanged: previousStatus !== nextStatus,
    previousStatus,
    status: nextStatus,
    statusLabel: warehouseReturnStatusLabel(nextStatus),
    returnCollected: formatWarehouseReturn(saved),
    returnCase: await loadReturnCase(storeId, q || orderId, saved),
    returnedProducts,
    stockRestock,
    order: await serializeWarehouseOrderHydrated(storeId, saved),
  };
}

export function formatWarehouseReturnScanResponse(payload = {}) {
  if (!payload.ok) {
    return {
      success: false,
      error: payload.error,
      q: payload.q || null,
      ...(payload.code ? { code: payload.code } : {}),
    };
  }
  return {
    success: true,
    mode: payload.mode,
    message: payload.message || null,
    appMessage: payload.appMessage || payload.message || null,
    q: payload.q || null,
    matchedTrackingKind: payload.matchedTrackingKind || null,
    matchedTrackingNumber: payload.matchedTrackingNumber || null,
    canCollect: payload.canCollect,
    alreadyCollected: payload.alreadyCollected,
    statusChanged: payload.statusChanged,
    previousStatus: payload.previousStatus || null,
    status: payload.status,
    statusLabel: payload.statusLabel,
    returnCollected: payload.returnCollected,
    returnCase: payload.returnCase,
    returnedProducts: payload.returnedProducts || [],
    stockRestock: payload.stockRestock || null,
    order: payload.order,
  };
}
