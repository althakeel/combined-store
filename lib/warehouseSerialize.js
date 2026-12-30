import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { emxTrackingUrl, nextDropAwb, waslahAwb } from '@/lib/courier';
import { getEmxTrackingNumber, getReturnEmxTrackingNumber } from '@/lib/warehouseLookup';

function readableImage(storeId, url) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (storeId === 'hamody' && value.includes('hamody-uploads.s3')) {
    const key = value.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key}`;
  }
  return value;
}

export function absoluteHttpsUrl(storeId, url) {
  const value = readableImage(storeId, url);
  if (!value || value === '/placeholder.png') return '';
  if (/^https:\/\//i.test(value)) return value;
  if (/^http:\/\//i.test(value)) return value.replace(/^http:/i, 'https:');
  const base = String(STORES[storeId]?.siteUrl || '').replace(/\/+$/, '');
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return `${base}${value}`;
  return `${base}/${value.replace(/^\//, '')}`;
}

function productImage(storeId, product) {
  const images = Array.isArray(product?.images) ? product.images : [];
  const raw = images.find(Boolean) || product?.image || (Array.isArray(product?.externalImages) ? product.externalImages.find(Boolean) : '') || '';
  return absoluteHttpsUrl(storeId, raw);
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

function orderItemsOf(order) {
  if (Array.isArray(order?.orderItems) && order.orderItems.length) return order.orderItems;
  if (Array.isArray(order?.items) && order.items.length) return order.items;
  return [];
}

export function formatWarehousePacking(order = {}) {
  const packing = order?.warehousePacking || {};
  if (!packing.packed) {
    return {
      packed: false,
      packedAt: null,
      packedByUid: null,
      packedByName: null,
      packedByEmail: null,
      previousStatus: null,
      notes: null,
      emailSentAt: null,
    };
  }
  return {
    packed: true,
    packedAt: packing.packedAt || null,
    packedByUid: packing.packedByUid || null,
    packedByName: packing.packedByName || null,
    packedByEmail: packing.packedByEmail || null,
    previousStatus: packing.previousStatus || null,
    notes: packing.notes || null,
    emailSentAt: packing.emailSentAt || null,
  };
}

export function formatWarehouseReturn(order = {}) {
  const collected = order?.warehouseReturn || {};
  if (!collected.collected) {
    return {
      collected: false,
      collectedAt: null,
      collectedByUid: null,
      collectedByName: null,
      collectedByEmail: null,
      previousStatus: null,
      status: null,
      notes: null,
      scan: null,
      stockRestocked: false,
      stockRestockedAt: null,
      stockRestock: null,
    };
  }
  return {
    collected: true,
    collectedAt: collected.collectedAt || null,
    collectedByUid: collected.collectedByUid || null,
    collectedByName: collected.collectedByName || null,
    collectedByEmail: collected.collectedByEmail || null,
    previousStatus: collected.previousStatus || null,
    status: collected.status || null,
    notes: collected.notes || null,
    scan: collected.scan || null,
    stockRestocked: Boolean(collected.stockRestockedAt),
    stockRestockedAt: collected.stockRestockedAt || null,
    stockRestock: collected.stockRestock || null,
  };
}

async function loadProducts(storeId, orders) {
  const ids = [];
  const skus = [];
  for (const order of orders) {
    for (const item of orderItemsOf(order)) {
      const id = itemProductId(item);
      if (id && ObjectId.isValid(id)) ids.push(new ObjectId(id));
      if (item?.sku) skus.push(String(item.sku).trim());
    }
  }
  const clauses = [];
  if (ids.length) clauses.push({ _id: { $in: ids } });
  if (skus.length) clauses.push({ sku: { $in: skus } });
  const byId = {};
  const bySku = {};
  if (!clauses.length) return { byId, bySku };
  const db = await getStoreDb(storeId);
  const products = await db.collection('products')
    .find({ $or: clauses })
    .project({ name: 1, sku: 1, images: 1, image: 1, externalImages: 1, variants: 1 })
    .toArray();
  for (const product of products) {
    byId[String(product._id)] = product;
    if (product.sku) bySku[String(product.sku).trim()] = product;
    for (const variant of product.variants || []) {
      if (variant?.sku) bySku[String(variant.sku).trim()] = product;
    }
  }
  return { byId, bySku };
}

function serializeItems(storeId, order, maps) {
  return orderItemsOf(order).map((item, index) => {
    const product = maps.byId[itemProductId(item)] || maps.bySku[String(item?.sku || '').trim()] || null;
    const fallback = item?.image || item?.thumbnail || item?.imageUrl || '';
    return {
      itemIndex: index,
      productId: itemProductId(item) || null,
      name: String(item?.name || item?.productName || product?.name || 'Item').trim(),
      quantity: Number(item?.quantity) || 1,
      sku: String(item?.sku || product?.sku || '').trim() || null,
      image: productImage(storeId, product) || absoluteHttpsUrl(storeId, fallback) || null,
      variantOptions: item?.variantOptions || null,
    };
  });
}

export function serializeWarehouseOrder(storeId, order = {}, maps = { byId: {}, bySku: {} }) {
  const emxTrackingNumber = getEmxTrackingNumber(order) || waslahAwb(order) || '';
  const returnPickupAwb = getReturnEmxTrackingNumber(order) || String(order?.waslahReturn?.trackingNumber || '').trim() || null;
  const waslahOrderId = String(order?.waslah?.orderId || '').trim() || null;
  const ndAwb = nextDropAwb(order);
  const labelCount = Number(order?.waslah?.labelDownloadCount || order?.labelDownloadCount || 0);
  const packing = formatWarehousePacking(order);
  const liveStatus = order?.waslah?.appStatus || order?.waslah?.carrierStatus || order?.waslah?.currentStatus || null;

  return {
    storeId,
    _id: String(order?._id || ''),
    orderId: String(order?._id || ''),
    shortOrderNumber: order?.shortOrderNumber != null ? String(order.shortOrderNumber) : null,
    status: String(order?.status || '').toUpperCase() || null,
    courier: order?.courier || (ndAwb ? 'Next Drop' : waslahOrderId ? 'EMX' : null),
    trackingNumber: emxTrackingNumber || null,
    emxTrackingNumber: emxTrackingNumber || null,
    waslahTrackingNumber: String(order?.waslah?.waslahTrackingNumber || '').trim() || null,
    trackingUrl: emxTrackingNumber ? emxTrackingUrl(emxTrackingNumber) : (order?.trackingUrl || null),
    labelReady: Boolean(waslahOrderId || ndAwb || order?.waslah?.labelUrl),
    labelDownloadCount: labelCount,
    labelPrintedAt: order?.waslah?.labelPrintedAt || order?.labelPrintedAt || null,
    labelUrl: absoluteHttpsUrl(storeId, order?.waslah?.labelUrl || order?.labelUrl || '') || null,
    pickup: {
      requested: Boolean(order?.waslah?.pickupRequestedAt),
      requestedAt: order?.waslah?.pickupRequestedAt || null,
      type: order?.waslah?.pickupType || null,
      date: order?.waslah?.pickupDate || null,
      time: order?.waslah?.pickupTime || null,
      vehicle: order?.waslah?.pickupVehicle || null,
    },
    warehousePacking: packing,
    returnCollected: formatWarehouseReturn(order),
    warehouseReturn: formatWarehouseReturn(order),
    returnPickup: order?.waslahReturn?.orderId || returnPickupAwb
      ? {
        orderId: String(order?.waslahReturn?.orderId || '').trim() || null,
        trackingNumber: returnPickupAwb,
        reference: order?.waslahReturn?.reference || null,
        originalTrackingNumber: order?.waslahReturn?.originalTrackingNumber || emxTrackingNumber || null,
        trackingUrl: returnPickupAwb ? emxTrackingUrl(returnPickupAwb) : null,
      }
      : null,
    waslahReturn: order?.waslahReturn || null,
    waslah: {
      orderId: waslahOrderId,
      serviceId: order?.waslah?.serviceId || null,
      reference: order?.waslah?.reference || null,
      trackingNumber: emxTrackingNumber || String(order?.waslah?.trackingNumber || '').trim() || null,
      liveStatus,
      currentStatus: order?.waslah?.currentStatus || null,
      currentSubtag: order?.waslah?.currentSubtag || null,
      lastLocation: order?.waslah?.lastLocation || null,
      lastEventAt: order?.waslah?.lastEventAt || null,
      lastStatusSyncAt: order?.waslah?.lastStatusSyncAt || null,
      events: Array.isArray(order?.waslah?.events) ? order.waslah.events : [],
      cancelledAt: order?.waslah?.cancelledAt || null,
      labelUrl: absoluteHttpsUrl(storeId, order?.waslah?.labelUrl || '') || null,
    },
    nextdrop: {
      awbNumber: ndAwb || String(order?.nextdrop?.awbNumber || '').trim(),
      reference: String(order?.nextdrop?.reference || '').trim(),
      status: String(order?.nextdrop?.status || order?.nextdrop?.currentStatus || order?.nextdrop?.appStatus || '').trim(),
    },
    customer: {
      name: order?.guestName
        || order?.shippingAddress?.name
        || [order?.shippingAddress?.firstName, order?.shippingAddress?.lastName].filter(Boolean).join(' ')
        || null,
      phone: order?.guestPhone || order?.shippingAddress?.phone || null,
      email: order?.guestEmail || order?.shippingAddress?.email || null,
    },
    shippingAddress: order?.shippingAddress || null,
    paymentMethod: order?.paymentMethod || null,
    total: order?.total ?? null,
    currency: order?.currency || 'AED',
    items: serializeItems(storeId, order, maps),
    createdAt: order?.createdAt || null,
    updatedAt: order?.updatedAt || null,
  };
}

export async function serializeWarehouseOrderHydrated(storeId, order) {
  if (!order) return null;
  const maps = await loadProducts(storeId, [order]);
  return serializeWarehouseOrder(storeId, order, maps);
}

export async function serializeWarehouseOrdersHydrated(storeId, orders = []) {
  const maps = await loadProducts(storeId, orders);
  return orders.map((order) => serializeWarehouseOrder(storeId, order, maps));
}

export const WAREHOUSE_TRACKING_QUEUE_STATUSES = [
  'WAITING_FOR_PICKUP',
  'PICKUP_REQUESTED',
  'PROCESSING',
  'ORDER_PLACED',
  'SHIPPED',
];
