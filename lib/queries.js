import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES, resolveStoreIds } from '@/lib/stores';
import { attachCompareImages, getCompareCatalog } from '@/lib/compareCache';
import { descriptionsDiffer, getDetailIndex, peekDetailIndex, warmDetailIndex } from '@/lib/detailCompare';
import { attachCategoryNames, categoryFilter, categoryFilterValue, categoryProductIds, withCategoryFilter } from '@/lib/bulkCategories';
import { DETAIL_GROUPS } from '@/lib/detailGroups';
import { VARIANT_PROJECTION, matchedVariants } from '@/lib/variantSearch';
import { courierFilter, shipmentSummary } from '@/lib/courier';
import { fromDubaiInput } from '@/lib/manifestRange';
import { progressBus } from '@/lib/progressBus';
import { buildDuplicateIndex, duplicateIdsForStore, tagDuplicateOrder } from '@/lib/orderDuplicates';

const ORDER_ACTIVE = {
  deletedAt: null,
  fulfillmentKind: { $ne: 'RETURN' },
  'attribution.utmMedium': { $ne: 'return_order' },
};

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function dubaiStartOfDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return new Date(`${parts}T00:00:00+04:00`);
}

function money(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function productImage(storeId, product) {
  const images = Array.isArray(product?.images) ? product.images : [];
  const raw = images.find(Boolean) || product?.image || (Array.isArray(product?.externalImages) ? product.externalImages.find(Boolean) : '') || '';
  return readableImage(storeId, raw);
}

function readableImage(storeId, url) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (storeId === 'hamody' && value.includes('hamody-uploads.s3')) {
    const key = value.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key}`;
  }
  return value;
}

function orderCustomer(order) {
  return (
    order?.shippingAddress?.name
    || order?.guestName
    || order?.shippingAddress?.email
    || order?.guestEmail
    || 'Guest'
  );
}

function orderPhone(order) {
  return order?.shippingAddress?.phone || order?.guestPhone || '';
}

function orderItemsOf(order) {
  if (Array.isArray(order?.orderItems) && order.orderItems.length) return order.orderItems;
  if (Array.isArray(order?.items) && order.items.length) return order.items;
  return [];
}

function addressLine(address = {}) {
  const seen = new Set();
  return [address.street, address.district, address.city, address.state, address.zip, address.country]
    .map((value) => String(value || '').trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (!value || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(', ');
}

function variantLabel(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return '';
  return Object.entries(options)
    .map(([key, value]) => {
      const text = String(value ?? '').trim();
      return text ? `${key}: ${text}` : '';
    })
    .filter(Boolean)
    .join(' · ');
}

function itemProductId(item) {
  const value = item?.productId;
  if (!value) return '';
  if (typeof value === 'object') return String(value._id || value.id || '');
  return String(value);
}

function serializeOrderItem(item) {
  const quantity = Number(item.quantity || 0);
  const price = money(item.price);
  return {
    productId: itemProductId(item),
    name: item.name || item.productName || 'Item',
    sku: item.sku || '',
    quantity,
    price,
    lineTotal: money(price * quantity),
    variant: variantLabel(item.variantOptions),
    lineStatus: item.lineStatus || '',
    lineStatusNote: item.lineStatusNote || '',
    image: '',
    brand: '',
    productUrl: '',
  };
}

function serializeOrder(storeId, order) {
  const items = orderItemsOf(order);
  const address = order?.shippingAddress || {};
  return {
    id: String(order._id),
    storeId,
    storeName: STORES[storeId].name,
    orderNumber: order.shortOrderNumber || '',
    customer: orderCustomer(order),
    phone: orderPhone(order),
    phoneCode: address.phoneCode || '',
    alternatePhone: order.alternatePhone || address.alternatePhone || '',
    email: address.email || order?.guestEmail || '',
    city: address.city || '',
    addressLine: addressLine(address),
    street: address.street || '',
    district: address.district || '',
    state: address.state || '',
    zip: address.zip || '',
    country: address.country || '',
    total: money(order.total),
    shippingFee: money(order.shippingFee),
    codFee: money(order.codFee),
    shippingMethod: order.shippingMethod || '',
    customerPickup: Boolean(order.customerPickup),
    paymentMethod: order.paymentMethod || '',
    paymentStatus: order.paymentStatus || (order.isPaid ? 'PAID' : ''),
    isPaid: Boolean(order.isPaid),
    status: order.status || '',
    trackingId: order.trackingId || order?.waslah?.emxTrackingNumber || order?.waslah?.trackingNumber || '',
    courier: order.courier || '',
    trackingUrl: order.trackingUrl || '',
    shipment: shipmentSummary(storeId, order),
    clientChannel: order.clientChannel || '',
    clientPlatform: order.clientPlatform || '',
    couponCode: order?.coupon?.code || order?.coupon?.couponCode || '',
    walletDiscount: money(order.walletDiscount),
    coinsRedeemed: money(order.coinsRedeemed),
    createdAt: order.createdAt || null,
    updatedAt: order.updatedAt || null,
    itemCount: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    items: items.map(serializeOrderItem),
    dashboardUrl: `${STORES[storeId].ordersUrl}`,
  };
}

function publicOrderImage(storeId, url) {
  const value = readableImage(storeId, url);
  if (!value) return '';
  if (value.startsWith('/')) return `${STORES[storeId].siteUrl}${value}`;
  return value;
}

async function enrichOrderItems(storeId, order, serialized) {
  const rawItems = orderItemsOf(order);
  const ids = [];
  const skus = [];
  for (const item of rawItems) {
    const id = itemProductId(item);
    if (id && ObjectId.isValid(id)) ids.push(new ObjectId(id));
    if (item?.sku) skus.push(String(item.sku).trim());
  }
  const clauses = [];
  if (ids.length) clauses.push({ _id: { $in: ids } });
  if (skus.length) clauses.push({ sku: { $in: skus } });
  const byId = {};
  const bySku = {};
  if (clauses.length) {
    const db = await getStoreDb(storeId);
    const products = await db.collection('products')
      .find({ $or: clauses })
      .project({ name: 1, sku: 1, brand: 1, slug: 1, images: 1, image: 1, externalImages: 1 })
      .toArray();
    for (const product of products) {
      byId[String(product._id)] = product;
      if (product.sku) bySku[String(product.sku).trim()] = product;
    }
  }

  serialized.items = serialized.items.map((item, index) => {
    const raw = rawItems[index] || {};
    const product = byId[item.productId] || bySku[item.sku] || null;
    const fallbackImage = raw.image || raw.imageUrl || (Array.isArray(raw.images) ? raw.images.find(Boolean) : '') || '';
    const image = publicOrderImage(storeId, productImage(storeId, product) || fallbackImage);
    const slug = product?.slug || '';
    return {
      ...item,
      name: item.name || product?.name || 'Item',
      brand: product?.brand || '',
      image,
      productUrl: slug ? `${STORES[storeId].siteUrl}/product/${slug}` : '',
    };
  });
  return serialized;
}

function serializeProduct(storeId, product) {
  return {
    id: String(product._id),
    storeId,
    storeName: STORES[storeId].name,
    name: product.name || '',
    sku: product.sku || '',
    slug: product.slug || '',
    price: money(product.price),
    compareAt: money(product.AED),
    stockQuantity: Number(product.stockQuantity || 0),
    inStock: product.inStock !== false,
    published: product.published !== false,
    image: productImage(storeId, product),
    brand: product.brand || '',
    updatedAt: product.updatedAt || product.createdAt || null,
    productUrl: product.slug ? `${STORES[storeId].siteUrl}/product/${product.slug}` : STORES[storeId].siteUrl,
    dashboardUrl: STORES[storeId].productsUrl,
  };
}

function orderSearchFilter(q) {
  const text = String(q || '').trim();
  if (!text) return null;
  const rx = new RegExp(escapeRegex(text), 'i');
  const or = [
    { guestName: rx },
    { guestEmail: rx },
    { guestPhone: rx },
    { trackingId: rx },
    { 'waslah.emxTrackingNumber': rx },
    { 'nextdrop.awbNumber': rx },
    { 'shippingAddress.name': rx },
    { 'shippingAddress.email': rx },
    { 'shippingAddress.phone': rx },
    { paymentMethod: rx },
    { status: rx },
  ];
  if (/^\d+$/.test(text)) or.push({ shortOrderNumber: Number(text) });
  return { $or: or };
}

function productSearchFilter(q) {
  const text = String(q || '').trim();
  if (!text) return null;
  const rx = new RegExp(escapeRegex(text), 'i');
  return { $or: [{ name: rx }, { sku: rx }, { 'variants.sku': rx }, { brand: rx }, { slug: rx }] };
}

async function withStore(storeId, fn) {
  try {
    const db = await getStoreDb(storeId);
    const data = await fn(db);
    return { storeId, ok: true, ...data };
  } catch (error) {
    return { storeId, ok: false, error: error?.message || 'Store query failed' };
  }
}

export async function getOverview(storeParam, onProgress) {
  const storeIds = resolveStoreIds(storeParam);
  const groups = [
    { id: 'orders', from: 0, to: 5 },
    { id: 'products', from: 5, to: 9 },
    { id: 'revenue', from: 9, to: 11 },
    { id: 'recent', from: 11, to: 13 },
  ].map((group) => ({ ...group, done: 0, ms: 0, total: (group.to - group.from) * storeIds.length }));
  const startedAt = Date.now();
  const report = () => onProgress?.('parallel', groups.map(({ id, done, total, ms }) => ({ id, done, total, ms })));
  const track = (queries) => {
    if (!onProgress) return queries;
    return queries.map((query, index) => {
      const group = groups.find((item) => index >= item.from && index < item.to);
      return Promise.resolve(query).finally(() => {
        group.done += 1;
        group.ms = Date.now() - startedAt;
        report();
      });
    });
  };
  report();
  const todayStart = dubaiStartOfDay();
  const weekStart = new Date(todayStart.getTime() - 6 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(todayStart.getTime() - 29 * 24 * 60 * 60 * 1000);
  const seriesStart = new Date(todayStart.getTime() - 59 * 24 * 60 * 60 * 1000);

  const results = await Promise.all(storeIds.map((storeId) => withStore(storeId, async (db) => {
    const orders = db.collection('orders');
    const products = db.collection('products');

    const [
      orderCount,
      todayOrders,
      weekOrders,
      monthOrders,
      pendingOrders,
      productCount,
      publishedCount,
      lowStockCount,
      outOfStockCount,
      revenueAgg,
      todayRevenueAgg,
      recentOrders,
      daily,
    ] = await Promise.all(track([
      orders.countDocuments(ORDER_ACTIVE),
      orders.countDocuments({ ...ORDER_ACTIVE, createdAt: { $gte: todayStart } }),
      orders.countDocuments({ ...ORDER_ACTIVE, createdAt: { $gte: weekStart } }),
      orders.countDocuments({ ...ORDER_ACTIVE, createdAt: { $gte: monthStart } }),
      orders.countDocuments({
        ...ORDER_ACTIVE,
        status: { $in: ['ORDER_PLACED', 'PROCESSING', 'AWAITING_PAYMENT'] },
      }),
      products.countDocuments({}),
      products.countDocuments({ published: { $ne: false } }),
      products.countDocuments({ stockQuantity: { $gt: 0, $lt: 20 } }),
      products.countDocuments({ $or: [{ inStock: false }, { stockQuantity: { $lte: 0 } }] }),
      orders.aggregate([
        { $match: { ...ORDER_ACTIVE, status: { $nin: ['CANCELLED', 'CANCELED'] } } },
        { $group: { _id: null, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
      ]).toArray(),
      orders.aggregate([
        {
          $match: {
            ...ORDER_ACTIVE,
            createdAt: { $gte: todayStart },
            status: { $nin: ['CANCELLED', 'CANCELED'] },
          },
        },
        { $group: { _id: null, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
      ]).toArray(),
      orders.find(ORDER_ACTIVE, { projection: ORDER_LIST_PROJECTION }).sort({ createdAt: -1 }).limit(8).toArray(),
      orders.aggregate([
        { $match: { ...ORDER_ACTIVE, createdAt: { $gte: seriesStart } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Dubai' } },
            orders: { $sum: 1 },
            revenue: {
              $sum: {
                $cond: [
                  { $in: ['$status', ['CANCELLED', 'CANCELED']] },
                  0,
                  { $ifNull: ['$total', 0] },
                ],
              },
            },
          },
        },
      ]).toArray(),
    ]));

    return {
      stats: {
        orders: orderCount,
        todayOrders,
        weekOrders,
        monthOrders,
        pendingOrders,
        products: productCount,
        publishedProducts: publishedCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
        revenue: money(revenueAgg[0]?.revenue),
        todayRevenue: money(todayRevenueAgg[0]?.revenue),
      },
      recentOrders: recentOrders.map((order) => serializeOrder(storeId, order)),
      daily,
    };
  })));

  const stores = {};
  const recentOrders = [];
  const totals = {
    orders: 0,
    todayOrders: 0,
    weekOrders: 0,
    monthOrders: 0,
    pendingOrders: 0,
    products: 0,
    publishedProducts: 0,
    lowStock: 0,
    outOfStock: 0,
    revenue: 0,
    todayRevenue: 0,
  };

  for (const result of results) {
    stores[result.storeId] = result.ok
      ? { ok: true, ...STORES[result.storeId], stats: result.stats }
      : { ok: false, ...STORES[result.storeId], error: result.error };
    if (!result.ok) continue;
    for (const key of Object.keys(totals)) totals[key] += result.stats[key] || 0;
    recentOrders.push(...result.recentOrders);
  }

  recentOrders.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  const byStore = {};
  for (const result of results) {
    if (result.ok) byStore[result.storeId] = new Map(result.daily.map((row) => [row._id, row]));
  }
  const series = Array.from({ length: 60 }, (_, index) => {
    const date = new Date(seriesStart.getTime() + index * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const point = { date };
    for (const storeId of Object.keys(byStore)) {
      const row = byStore[storeId].get(date);
      point[storeId] = { orders: row?.orders || 0, revenue: money(row?.revenue) };
    }
    return point;
  });

  return {
    totals,
    stores,
    series,
    recentOrders: recentOrders.slice(0, 12),
  };
}

function storeCounter(onProgress, step, total) {
  let done = 0;
  onProgress?.(step, 0, total);
  return (result) => {
    done += 1;
    onProgress?.(step, done, total);
    return result;
  };
}

const ORDER_LIST_PROJECTION = {
  shortOrderNumber: 1, status: 1, shippingAddress: 1, guestName: 1, guestEmail: 1, guestPhone: 1,
  alternatePhone: 1, total: 1, shippingFee: 1, codFee: 1, shippingMethod: 1, customerPickup: 1,
  paymentMethod: 1, paymentStatus: 1, isPaid: 1, trackingId: 1, courier: 1, trackingUrl: 1,
  clientChannel: 1, clientPlatform: 1, coupon: 1, walletDiscount: 1, coinsRedeemed: 1,
  createdAt: 1, updatedAt: 1, orderItems: 1, items: 1,
  'nextdrop.awbNumber': 1, 'nextdrop.processed': 1, 'nextdrop.currentStatus': 1, 'nextdrop.appStatus': 1,
  'nextdrop.statusDetails': 1, 'nextdrop.lastRemarks': 1,
  'waslah.orderId': 1, 'waslah.emxTrackingNumber': 1, 'waslah.trackingNumber': 1, 'waslah.cancelledAt': 1,
  'waslah.appStatus': 1, 'waslah.carrierStatus': 1, 'waslah.currentStatus': 1, 'waslah.lastSubtagMessage': 1,
  'waslah.labelDownloadCount': 1, 'waslah.labelPrintedAt': 1, 'waslah.labelUrl': 1, 'waslah.pickupRequestedAt': 1,
  'emx.awbNumber': 1, 'emx.processed': 1, 'emx.currentStatus': 1, 'emx.appStatus': 1,
};

const statusCache = globalThis.__hamstoreOrderStatuses || (globalThis.__hamstoreOrderStatuses = {});

async function orderStatuses(storeId, orders) {
  const cached = statusCache[storeId];
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.values;
  const values = (await orders.distinct('status', ORDER_ACTIVE)).filter(Boolean);
  statusCache[storeId] = { at: Date.now(), values };
  return values;
}

export async function getOrders({ store, q, status, courier, from, to, page, limit, duplicates, onProgress }) {
  const storeIds = resolveStoreIds(store);
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(limit) || 20));
  const fetchCount = pageNum * pageSize;
  const onlyDuplicates = ['1', 'true', 'only'].includes(String(duplicates || '').toLowerCase());
  const filter = { ...ORDER_ACTIVE };
  if (status && status !== 'ALL') filter.status = String(status).toUpperCase();
  const fromTime = fromDubaiInput(from);
  const toTime = fromDubaiInput(to);
  if (fromTime || toTime) {
    filter.createdAt = {
      ...(fromTime ? { $gte: fromTime } : {}),
      ...(toTime ? { $lt: toTime } : {}),
    };
  }
  const search = orderSearchFilter(q);
  const clauses = [filter, search, courierFilter(courier)].filter(Boolean);
  const query = clauses.length > 1 ? { $and: clauses } : filter;
  const duplicateIndex = await buildDuplicateIndex(storeIds, query, onProgress);

  const counted = storeCounter(onProgress, 'load', storeIds.length);
  const results = await Promise.all(storeIds.map((storeId) => withStore(storeId, async (db) => {
    const orders = db.collection('orders');
    const storeQuery = onlyDuplicates
      ? { $and: [query, { _id: { $in: duplicateIdsForStore(duplicateIndex, storeId) } }] }
      : query;
    const [total, rows, statuses] = await Promise.all([
      orders.countDocuments(storeQuery),
      orders.find(storeQuery, { projection: ORDER_LIST_PROJECTION }).sort({ createdAt: -1, shortOrderNumber: -1 }).limit(fetchCount).toArray(),
      orderStatuses(storeId, orders),
    ]);
    return {
      total,
      statuses,
      orders: rows.map((order) => ({
        ...serializeOrder(storeId, order),
        duplicate: tagDuplicateOrder(duplicateIndex, storeId, order),
      })),
    };
  }).then(counted)));

  const merged = [];
  const statusSet = new Set();
  let total = 0;
  const errors = [];

  for (const result of results) {
    if (!result.ok) {
      errors.push({ storeId: result.storeId, error: result.error });
      continue;
    }
    total += result.total;
    merged.push(...result.orders);
    result.statuses.forEach((value) => statusSet.add(value));
    result.orders.forEach((order) => { if (order.status) statusSet.add(order.status); });
  }

  merged.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const start = (pageNum - 1) * pageSize;

  return {
    total,
    page: pageNum,
    limit: pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    statuses: [...statusSet].sort(),
    orders: merged.slice(start, start + pageSize),
    errors,
  };
}

export async function getOrderDetail(storeId, orderId) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  if (!ObjectId.isValid(orderId)) throw new Error('Invalid order id');
  const db = await getStoreDb(storeId);
  const order = await db.collection('orders').findOne({ _id: new ObjectId(orderId) });
  if (!order) return null;
  const serialized = serializeOrder(storeId, order);
  serialized.shipment = shipmentSummary(storeId, order, { full: true });
  const duplicateIndex = await buildDuplicateIndex([storeId], { ...ORDER_ACTIVE });
  serialized.duplicate = tagDuplicateOrder(duplicateIndex, storeId, order);
  return enrichOrderItems(storeId, order, serialized);
}

function belowAmountValue(value) {
  if (value === '' || value == null) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function belowFilter({ belowKind, belowAmount }) {
  const amount = belowAmountValue(belowAmount);
  if (amount == null) return null;
  if (belowKind === 'price') return { field: 'price', amount };
  if (belowKind === 'stock') return { field: 'stockQuantity', amount };
  return null;
}

function productQuery({ q, stock, published, belowKind, belowAmount }) {
  const filters = [];
  const search = productSearchFilter(q);
  if (search) filters.push(search);
  if (stock === 'low') filters.push({ stockQuantity: { $gt: 0, $lt: 20 } });
  if (stock === 'out') filters.push({ $or: [{ inStock: false }, { stockQuantity: { $lte: 0 } }] });
  if (stock === 'in') filters.push({ inStock: { $ne: false }, stockQuantity: { $gt: 0 } });
  if (published === 'yes') filters.push({ published: { $ne: false } });
  if (published === 'no') filters.push({ published: false });
  const below = belowFilter({ belowKind, belowAmount });
  if (below) filters.push({ [below.field]: { $lt: below.amount } });
  return filters.length ? { $and: filters } : {};
}

function priceCompareValue(value) {
  const next = String(value || 'all').trim().toLowerCase();
  return ['same', 'diff', 'store1920_higher', 'hamody_higher'].includes(next) ? next : 'all';
}

function descriptionCompareValue(value) {
  const next = String(value || 'all').trim().toLowerCase();
  return ['same', 'diff'].includes(next) ? next : 'all';
}

function matchesPriceCompare(row, priceCompare) {
  if (priceCompare === 'all') return true;
  if (!row.otherStore) return false;
  const store1920Price = row.storeId === 'store1920' ? Number(row.price) : Number(row.otherStore.price);
  const hamodyPrice = row.storeId === 'hamody' ? Number(row.price) : Number(row.otherStore.price);
  if (priceCompare === 'same') return store1920Price === hamodyPrice;
  if (priceCompare === 'diff') return store1920Price !== hamodyPrice;
  if (priceCompare === 'store1920_higher') return store1920Price > hamodyPrice;
  if (priceCompare === 'hamody_higher') return hamodyPrice > store1920Price;
  return true;
}

function pickOtherListing(matches, row) {
  if (!matches?.length) return null;
  if (matches.length === 1) return matches[0];
  const slug = String(row.slug || '').trim();
  const name = String(row.name || '').trim().toLowerCase();
  return matches.find((item) => slug && item.slug === slug)
    || matches.find((item) => name && String(item.name || '').trim().toLowerCase() === name)
    || matches.find((item) => item.published)
    || matches[0];
}

function pairListings(group) {
  const order = (list = []) => [...list].sort((a, b) => Number(b.published) - Number(a.published) || a.id.localeCompare(b.id));
  const left = order(group.store1920);
  const right = order(group.hamody);
  const pairs = new Map();
  const used = new Set();
  const link = (a, b) => {
    pairs.set(`store1920:${a.id}`, b);
    pairs.set(`hamody:${b.id}`, a);
    used.add(a.id);
    used.add(b.id);
  };
  for (const a of left) {
    const b = right.find((item) => !used.has(item.id) && a.slug && item.slug === a.slug);
    if (b) link(a, b);
  }
  for (const a of left) {
    if (used.has(a.id)) continue;
    const b = pickOtherListing(right.filter((item) => !used.has(item.id)), a);
    if (b) link(a, b);
  }
  return pairs;
}

function withOtherStore(row, skuMap) {
  const group = row.sku ? skuMap[String(row.sku).trim()] : null;
  if (group && !group.pairs) group.pairs = pairListings(group);
  const otherStore = group?.pairs.get(`${row.storeId}:${row.id}`) || null;
  let priceSide = null;
  if (otherStore) {
    if (Number(row.price) === Number(otherStore.price)) priceSide = 'same';
    else priceSide = Number(row.price) > Number(otherStore.price) ? 'higher' : 'lower';
  }
  const otherId = row.storeId === 'store1920' ? 'hamody' : 'store1920';
  const duplicateSku = !otherStore && Boolean(group?.[otherId]?.length);
  return { ...row, otherStore, priceSide, duplicateSku };
}

async function loadSkuMap(skus) {
  const skuMap = {};
  if (!skus.length) return skuMap;
  await Promise.all(['store1920', 'hamody'].map(async (storeId) => {
    try {
      const db = await getStoreDb(storeId);
      const matches = await db.collection('products')
        .find({ sku: { $in: skus } }, { batchSize: 5000 })
        .project({ sku: 1, name: 1, slug: 1, price: 1, stockQuantity: 1, published: 1 })
        .toArray();
      for (const match of matches) {
        const sku = String(match.sku || '').trim();
        if (!skuMap[sku]) skuMap[sku] = {};
        if (!skuMap[sku][storeId]) skuMap[sku][storeId] = [];
        skuMap[sku][storeId].push({
          id: String(match._id),
          name: match.name || '',
          slug: match.slug || '',
          price: money(match.price),
          stockQuantity: Number(match.stockQuantity || 0),
          published: match.published !== false,
        });
      }
    } catch {
      // Keep the product list even if the other store lookup fails.
    }
  }));
  return skuMap;
}

async function attachOtherStores(rows) {
  const skus = [...new Set(rows.map((row) => String(row.sku || '').trim()).filter(Boolean))];
  const skuMap = await loadSkuMap(skus);
  return rows.map((row) => withOtherStore(row, skuMap));
}

const LIST_PROJECTION = {
  name: 1,
  sku: 1,
  slug: 1,
  price: 1,
  AED: 1,
  stockQuantity: 1,
  inStock: 1,
  published: 1,
  brand: 1,
  updatedAt: 1,
  createdAt: 1,
};

function catalogProduct(storeId, side, other) {
  const otherStore = other
    ? {
      id: other.id,
      price: other.price,
      stockQuantity: other.stockQuantity,
      published: other.published,
    }
    : null;
  let priceSide = null;
  if (otherStore) {
    if (Number(side.price) === Number(otherStore.price)) priceSide = 'same';
    else priceSide = Number(side.price) > Number(otherStore.price) ? 'higher' : 'lower';
  }
  return {
    id: side.id,
    storeId,
    storeName: STORES[storeId].name,
    name: side.name || '',
    sku: side.sku || '',
    slug: '',
    price: money(side.price),
    compareAt: money(side.compareAt),
    stockQuantity: Number(side.stockQuantity || 0),
    inStock: side.inStock !== false,
    published: side.published !== false,
    image: '',
    brand: side.brand || '',
    updatedAt: null,
    productUrl: STORES[storeId].siteUrl,
    dashboardUrl: STORES[storeId].productsUrl,
    otherStore,
    priceSide,
  };
}

function catalogRowMatches(side, { q, stock, published, belowKind, belowAmount }) {
  const search = String(q || '').trim().toLowerCase();
  if (search) {
    const hay = `${side.name || ''} ${side.sku || ''} ${side.brand || ''} ${(side.variantSkus || []).join(' ')}`.toLowerCase();
    if (!hay.includes(search)) return false;
  }
  const stockQuantity = Number(side.stockQuantity || 0);
  if (stock === 'low' && !(stockQuantity > 0 && stockQuantity < 20)) return false;
  if (stock === 'out' && side.inStock !== false && stockQuantity > 0) return false;
  if (stock === 'in' && (side.inStock === false || stockQuantity <= 0)) return false;
  if (published === 'yes' && side.published === false) return false;
  if (published === 'no' && side.published !== false) return false;
  const below = belowFilter({ belowKind, belowAmount });
  if (below) {
    const current = below.field === 'price' ? Number(side.price || 0) : stockQuantity;
    if (!(current < below.amount)) return false;
  }
  return true;
}

async function hydrateProducts(rows) {
  const grouped = { store1920: [], hamody: [] };
  for (const row of rows) {
    if (grouped[row.storeId] && ObjectId.isValid(row.id)) grouped[row.storeId].push(new ObjectId(row.id));
  }
  const docs = { store1920: {}, hamody: {} };
  await Promise.all(['store1920', 'hamody'].map(async (storeId) => {
    if (!grouped[storeId].length) return;
    try {
      const db = await getStoreDb(storeId);
      const found = await db.collection('products').find({ _id: { $in: grouped[storeId] } }).project(PAGE_PROJECTION).toArray();
      for (const product of found) docs[storeId][String(product._id)] = serializeProduct(storeId, product);
    } catch {
      // Keep catalog fields if the live product lookup fails.
    }
  }));
  return rows.map((row) => {
    const live = docs[row.storeId]?.[row.id];
    if (!live) return row;
    const next = { ...row, ...live, otherStore: row.otherStore };
    if (next.otherStore) {
      if (Number(next.price) === Number(next.otherStore.price)) next.priceSide = 'same';
      else next.priceSide = Number(next.price) > Number(next.otherStore.price) ? 'higher' : 'lower';
    }
    return next;
  });
}

function skuEntry(product) {
  return {
    id: String(product._id),
    name: product.name || '',
    slug: product.slug || '',
    price: money(product.price),
    stockQuantity: Number(product.stockQuantity || 0),
    published: product.published !== false,
  };
}

function mergeStoreListings(rows) {
  const byKey = new Map(rows.map((row) => [`${row.storeId}:${row.id}`, row]));
  const merged = [];
  for (const row of rows) {
    const otherId = row.storeId === 'store1920' ? 'hamody' : 'store1920';
    const partner = row.otherStore ? byKey.get(`${otherId}:${row.otherStore.id}`) : null;
    if (partner && row.storeId === 'hamody') continue;
    const updated = Math.max(new Date(row.updatedAt || 0).getTime(), partner ? new Date(partner.updatedAt || 0).getTime() : 0);
    merged.push({ row, updated });
  }
  merged.sort((a, b) => b.updated - a.updated || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0));
  return merged.map((item) => item.row);
}

async function loadMatchingProducts(storeIds, query, onProgress, category) {
  const counted = storeCounter(onProgress, 'load', storeIds.length);
  const results = await Promise.all(storeIds.map((storeId) => withStore(storeId, async (db) => {
    const storeQuery = withCategoryFilter(query, await categoryFilter(storeId, category));
    const rows = await db.collection('products').find(storeQuery, { batchSize: 10000 }).project(LIST_PROJECTION).toArray();
    return { rows };
  }).then(counted)));
  const products = [];
  const errors = [];
  const skuMap = {};
  for (const result of results) {
    if (!result.ok) {
      errors.push({ storeId: result.storeId, error: result.error });
      continue;
    }
    for (const doc of result.rows) {
      products.push(serializeProduct(result.storeId, doc));
      const sku = String(doc.sku || '').trim();
      if (!sku) continue;
      skuMap[sku] ||= {};
      (skuMap[sku][result.storeId] ||= []).push(skuEntry(doc));
    }
  }

  const mixed = storeIds.length > 1;
  const filtered = Object.keys(query).length > 0 || Boolean(categoryFilterValue(category));
  let map = skuMap;
  onProgress?.('match');
  if (!mixed || filtered) {
    const skus = Object.keys(skuMap);
    map = {};
    const chunks = [];
    for (let i = 0; i < skus.length; i += 2000) chunks.push(skus.slice(i, i + 2000));
    let matched = 0;
    onProgress?.('match', 0, skus.length);
    const parts = await Promise.all(chunks.map(async (chunk) => {
      const part = await loadSkuMap(chunk);
      matched += chunk.length;
      onProgress?.('match', matched, skus.length);
      return part;
    }));
    for (const part of parts) Object.assign(map, part);
  }
  const rows = products.map((row) => withOtherStore(row, map));
  if (mixed) return { products: mergeStoreListings(rows), errors };
  rows.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  return { products: rows, errors };
}

export async function getProductsByKeys(items) {
  const grouped = { store1920: [], hamody: [] };
  for (const item of items || []) {
    if (!grouped[item.storeId] || !ObjectId.isValid(item.productId)) continue;
    grouped[item.storeId].push(new ObjectId(item.productId));
  }
  const rows = [];
  for (const storeId of ['store1920', 'hamody']) {
    if (!grouped[storeId].length) continue;
    const db = await getStoreDb(storeId);
    const docs = await db.collection('products').find({ _id: { $in: grouped[storeId] } }).toArray();
    rows.push(...docs.map((product) => serializeProduct(storeId, product)));
  }
  return attachOtherStores(rows);
}

function matchesDescriptionCompare(row, descriptionCompare, details) {
  if (descriptionCompare === 'all') return true;
  if (!row.both) return false;
  const differs = (details.get(row.sku) || []).includes('description');
  if (descriptionCompare === 'diff') return differs;
  if (descriptionCompare === 'same') return !differs;
  return true;
}

export async function listMatchingProducts({ store, q, stock, published, priceCompare, descriptionCompare, belowKind, belowAmount, category }) {
  const storeIds = resolveStoreIds(store);
  const compare = priceCompareValue(priceCompare);
  const descCompare = descriptionCompareValue(descriptionCompare);
  const catalog = await getCompareCatalog();
  const details = descCompare === 'all' ? new Map() : (await getDetailIndex(catalog)).bySku;
  const inCategory = {};
  for (const storeId of storeIds) inCategory[storeId] = await categoryProductIds(storeId, category);
  const products = [];
  for (const row of catalog.rows || []) {
    if (row.variantOnly) continue;
    if (!matchesDescriptionCompare(row, descCompare, details)) continue;
    for (const storeId of storeIds) {
      const side = row[storeId];
      if (side && inCategory[storeId] && !inCategory[storeId].has(String(side.id))) continue;
      if (!side || !catalogRowMatches(side, { q, stock, published, belowKind, belowAmount })) continue;
      const otherId = storeId === 'store1920' ? 'hamody' : 'store1920';
      const product = catalogProduct(storeId, side, row[otherId]);
      if (matchesPriceCompare(product, compare)) {
        products.push(product);
        break;
      }
    }
  }
  return { products, errors: catalog.errors || [] };
}

export async function listFilteredProducts({ store, q, stock, published, priceCompare, descriptionCompare, belowKind, belowAmount, category }) {
  const compare = priceCompareValue(priceCompare);
  const descCompare = descriptionCompareValue(descriptionCompare);
  if (compare !== 'all' || descCompare !== 'all') {
    return listMatchingProducts({ store, q, stock, published, priceCompare: compare, descriptionCompare: descCompare, belowKind, belowAmount, category });
  }
  return loadMatchingProducts(resolveStoreIds(store), productQuery({ q, stock, published, belowKind, belowAmount }), undefined, category);
}

export async function listFilteredProductKeys(filters) {
  const loaded = await listFilteredProducts(filters);
  const products = await attachDescriptionCompare(loaded.products);
  return {
    total: products.length,
    items: products.map((product) => ({
      storeId: product.storeId,
      productId: product.id,
      id: product.id,
      sku: product.sku || '',
      name: product.name || '',
      price: product.price,
      otherStore: product.otherStore || null,
      duplicateSku: Boolean(product.duplicateSku),
      descriptionMismatch: Boolean(product.descriptionMismatch),
    })),
    errors: loaded.errors || [],
  };
}

const CATALOG_TTL = 30 * 1000;
const catalogBus = progressBus('products');
const PAGE_PROJECTION = { ...LIST_PROJECTION, images: 1, image: 1, externalImages: 1 };

async function mergedCatalog(storeIds, onProgress) {
  const generation = globalThis.__hamstoreCompareGeneration || 0;
  const cached = globalThis.__hamstoreProductList;
  if (cached && cached.generation === generation && Date.now() - cached.at < CATALOG_TTL) {
    onProgress?.('load', storeIds.length, storeIds.length);
    onProgress?.('match');
    return cached.value;
  }
  onProgress?.('load', 0, storeIds.length);
  return catalogBus.follow(onProgress, () => {
    const pending = globalThis.__hamstoreProductListLoad;
    if (pending && pending.generation === generation) return pending.job;
    const job = loadMatchingProducts(storeIds, {}, catalogBus.send).then((value) => {
      if (!value.errors.length && generation === (globalThis.__hamstoreCompareGeneration || 0)) {
        globalThis.__hamstoreProductList = { at: Date.now(), generation, value };
      }
      return value;
    }).finally(() => {
      if (globalThis.__hamstoreProductListLoad?.job === job) globalThis.__hamstoreProductListLoad = null;
    });
    globalThis.__hamstoreProductListLoad = { generation, job };
    return job;
  });
}

async function liveProducts(rows) {
  const grouped = { store1920: [], hamody: [] };
  const otherOf = (storeId) => (storeId === 'store1920' ? 'hamody' : 'store1920');
  for (const row of rows) {
    if (ObjectId.isValid(row.id)) grouped[row.storeId]?.push(new ObjectId(row.id));
    if (row.otherStore && ObjectId.isValid(row.otherStore.id)) grouped[otherOf(row.storeId)].push(new ObjectId(row.otherStore.id));
  }
  const docs = { store1920: {}, hamody: {} };
  await Promise.all(Object.entries(grouped).map(async ([storeId, ids]) => {
    if (!ids.length) return;
    try {
      const db = await getStoreDb(storeId);
      const found = await db.collection('products').find({ _id: { $in: ids } }).project(PAGE_PROJECTION).toArray();
      for (const doc of found) docs[storeId][String(doc._id)] = doc;
    } catch {
      // Keep the list even if the refresh fails.
    }
  }));
  return rows.map((row) => {
    const doc = docs[row.storeId]?.[row.id];
    const next = doc ? { ...row, ...serializeProduct(row.storeId, doc) } : { ...row };
    const other = row.otherStore && docs[otherOf(row.storeId)][row.otherStore.id];
    if (other) next.otherStore = skuEntry(other);
    if (next.otherStore) {
      const diff = Number(next.price) - Number(next.otherStore.price);
      next.priceSide = diff === 0 ? 'same' : diff > 0 ? 'higher' : 'lower';
    }
    return next;
  });
}

async function attachMatchedVariants(products, q) {
  const search = String(q || '').trim();
  if (!search || !products.length) return products;
  const grouped = { store1920: [], hamody: [] };
  for (const product of products) {
    if (grouped[product.storeId] && ObjectId.isValid(product.id)) grouped[product.storeId].push(new ObjectId(product.id));
  }
  const found = {};
  await Promise.all(Object.entries(grouped).map(async ([storeId, ids]) => {
    if (!ids.length) return;
    try {
      const db = await getStoreDb(storeId);
      const docs = await db.collection('products').find({ _id: { $in: ids } }).project({ sku: 1, ...VARIANT_PROJECTION }).toArray();
      for (const doc of docs) found[`${storeId}:${doc._id}`] = matchedVariants(doc, search);
    } catch {
      // Keep the list even if the variant lookup fails.
    }
  }));
  return products.map((product) => {
    const variants = found[`${product.storeId}:${product.id}`];
    return variants?.length ? { ...product, variants } : product;
  });
}

const DESCRIPTION_PROJECTION = {
  description: 1,
  descriptionAr: 1,
  'attributes.description': 1,
  'attributes.descriptionAr': 1,
};

async function attachDescriptionCompare(products) {
  const grouped = { store1920: [], hamody: [] };
  const otherOf = (storeId) => (storeId === 'store1920' ? 'hamody' : 'store1920');
  for (const product of products) {
    if (!product.otherStore?.id) continue;
    if (ObjectId.isValid(product.id)) grouped[product.storeId]?.push(new ObjectId(product.id));
    if (ObjectId.isValid(product.otherStore.id)) grouped[otherOf(product.storeId)].push(new ObjectId(product.otherStore.id));
  }
  const docs = { store1920: {}, hamody: {} };
  await Promise.all(['store1920', 'hamody'].map(async (storeId) => {
    if (!grouped[storeId].length) return;
    try {
      const db = await getStoreDb(storeId);
      const found = await db.collection('products').find({ _id: { $in: grouped[storeId] } }).project(DESCRIPTION_PROJECTION).toArray();
      for (const doc of found) docs[storeId][String(doc._id)] = doc;
    } catch {
      // Keep the product list even if the description lookup fails.
    }
  }));
  return products.map((product) => {
    if (!product.otherStore?.id) return product;
    const otherId = otherOf(product.storeId);
    const left = docs[product.storeId]?.[product.id];
    const right = docs[otherId]?.[product.otherStore.id];
    if (!left || !right) return product;
    const store1920 = product.storeId === 'store1920' ? left : right;
    const hamody = product.storeId === 'hamody' ? left : right;
    return { ...product, descriptionMismatch: descriptionsDiffer(store1920, hamody) };
  });
}

export async function getProducts(options) {
  const result = await listProducts(options);
  const products = await attachMatchedVariants(result.products || [], options.q);
  const [named, flagged] = await Promise.all([
    attachCategoryNames(products),
    attachDescriptionCompare(products),
  ]);
  return {
    ...result,
    products: named.map((product, index) => (
      flagged[index]?.descriptionMismatch == null
        ? product
        : { ...product, descriptionMismatch: flagged[index].descriptionMismatch }
    )),
  };
}

async function listProducts({ store, q, stock, published, priceCompare, descriptionCompare, belowKind, belowAmount, category, page, limit, onProgress }) {
  const storeIds = resolveStoreIds(store);
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(limit) || 20));
  const compare = priceCompareValue(priceCompare);
  const descCompare = descriptionCompareValue(descriptionCompare);
  const query = productQuery({ q, stock, published, belowKind, belowAmount });

  if (compare !== 'all' || descCompare !== 'all') {
    onProgress?.('load');
    const loaded = await listMatchingProducts({ store, q, stock, published, priceCompare: compare, descriptionCompare: descCompare, belowKind, belowAmount, category });
    const total = loaded.products.length;
    const start = (pageNum - 1) * pageSize;
    onProgress?.('images');
    return {
      total,
      page: pageNum,
      limit: pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      products: await hydrateProducts(loaded.products.slice(start, start + pageSize)),
      errors: loaded.errors,
    };
  }

  if (storeIds.length > 1) {
    const loaded = Object.keys(query).length || categoryFilterValue(category)
      ? await loadMatchingProducts(storeIds, query, onProgress, category)
      : await mergedCatalog(storeIds, onProgress);
    onProgress?.('images');
    const total = loaded.products.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(pageNum, totalPages);
    const start = (current - 1) * pageSize;
    return {
      total,
      page: current,
      limit: pageSize,
      totalPages,
      products: await liveProducts(loaded.products.slice(start, start + pageSize)),
      errors: loaded.errors,
    };
  }

  onProgress?.('load');
  const result = await withStore(storeIds[0], async (db) => {
    const products = db.collection('products');
    const storeQuery = withCategoryFilter(query, await categoryFilter(storeIds[0], category));
    const [total, rows] = await Promise.all([
      products.countDocuments(storeQuery),
      products.find(storeQuery).project(PAGE_PROJECTION).sort({ updatedAt: -1, createdAt: -1 }).skip((pageNum - 1) * pageSize).limit(pageSize).toArray(),
    ]);
    return { total, products: rows.map((product) => serializeProduct(storeIds[0], product)) };
  });
  const total = result.ok ? result.total : 0;
  onProgress?.('match');
  return {
    total,
    page: pageNum,
    limit: pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    products: result.ok ? await attachOtherStores(result.products) : [],
    errors: result.ok ? [] : [{ storeId: result.storeId, error: result.error }],
  };
}

function priceGap(row) {
  if (!row?.priceMismatch) return null;
  return Number(Math.abs(Number(row.priceDiff) || 0).toFixed(2));
}

function priceGapOptions(rows) {
  const counts = new Map();
  for (const row of rows) {
    const gap = priceGap(row);
    if (gap == null) continue;
    counts.set(gap, (counts.get(gap) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([amount, count]) => ({ amount, count }));
}

const skuOrder = new Intl.Collator();

function compareSnapshot(row, details) {
  const side = (value) => (value ? { id: value.id, price: value.price, brand: value.brand } : null);
  return {
    sku: row.sku,
    name: row.name,
    both: row.both,
    onlyStore1920: row.onlyStore1920,
    onlyHamody: row.onlyHamody,
    priceMismatch: row.priceMismatch,
    ...(row.variantOnly ? { variantOnly: true } : {}),
    details,
    store1920: side(row.store1920),
    hamody: side(row.hamody),
  };
}

export async function getCompare({ q, match, page, limit, refresh, keys, all, details: detailsMode, onProgress }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(limit) || 20));
  const search = String(q || '').trim().toLowerCase();
  const matchFilter = String(match || 'all').trim().toLowerCase();
  const catalog = await getCompareCatalog({ force: String(refresh || '') === '1', onProgress });
  onProgress?.('match');
  if (!catalog.sorted) {
    catalog.rows.sort((a, b) => skuOrder.compare(a.sku, b.sku));
    catalog.sorted = true;
  }

  const errors = [...(catalog.errors || [])];
  let details = new Map();
  let detailsReady = false;
  const detailsRequired = String(detailsMode || '') === '1'
    || Boolean(all)
    || matchFilter === 'details'
    || matchFilter.startsWith('details:');
  if (!errors.length) {
    try {
      const ready = peekDetailIndex(catalog);
      if (ready) {
        details = ready.bySku;
        detailsReady = true;
      } else if (detailsRequired) {
        onProgress?.('details');
        details = (await getDetailIndex(catalog)).bySku;
        detailsReady = true;
      } else {
        warmDetailIndex(catalog);
      }
    } catch (error) {
      errors.push({ storeId: 'details', error: error?.message || 'Could not compare product details' });
    }
  }
  const detailsOf = (row) => (row.both ? details.get(row.sku) || [] : []);

  let rows = catalog.rows;
  if (search) {
    rows = rows.filter((row) => {
      const hay = `${row.sku} ${row.store1920?.name || ''} ${row.hamody?.name || ''}`.toLowerCase();
      if (hay.includes(search)) return true;
      return [row.store1920, row.hamody].some((side) => side?.variantSkus?.some((sku) => sku.toLowerCase().includes(search)));
    });
  }

  const priceDiffs = priceGapOptions(rows);
  const counts = { all: rows.length, both: 0, missing: 0, same: 0, price: 0, stock: 0, details: 0, store1920: 0, hamody: 0 };
  const groupCounts = {};
  for (const row of rows) {
    if (row.both) counts.both += 1;
    else counts.missing += 1;
    if (row.priceMismatch) counts.price += 1;
    else if (row.both) counts.same += 1;
    if (row.stockMismatch) counts.stock += 1;
    if (row.onlyStore1920) counts.store1920 += 1;
    if (row.onlyHamody) counts.hamody += 1;
    const diff = detailsOf(row);
    if (!diff.length) continue;
    counts.details += 1;
    for (const key of diff) groupCounts[key] = (groupCounts[key] || 0) + 1;
  }

  if (matchFilter === 'both') rows = rows.filter((row) => row.both);
  if (matchFilter === 'missing') rows = rows.filter((row) => row.onlyStore1920 || row.onlyHamody);
  if (matchFilter === 'store1920') rows = rows.filter((row) => row.onlyStore1920);
  if (matchFilter === 'hamody') rows = rows.filter((row) => row.onlyHamody);
  if (matchFilter === 'same') rows = rows.filter((row) => row.both && !row.priceMismatch);
  if (matchFilter === 'price') rows = rows.filter((row) => row.priceMismatch);
  if (matchFilter.startsWith('price:')) {
    const amount = Number(matchFilter.slice(6));
    rows = rows.filter((row) => priceGap(row) === Number(amount.toFixed(2)));
  }
  if (matchFilter === 'stock') rows = rows.filter((row) => row.stockMismatch);
  if (matchFilter === 'details') rows = rows.filter((row) => detailsOf(row).length);
  if (matchFilter.startsWith('details:')) {
    const key = matchFilter.slice(8);
    rows = rows.filter((row) => detailsOf(row).includes(key));
  }

  const total = rows.length;
  if (all) return { total, rows: rows.map((row) => ({ ...row, details: detailsOf(row) })), detailsReady, errors };
  if (keys) {
    return { total, items: rows.map((row) => compareSnapshot(row, detailsOf(row))) };
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(pageNum, totalPages);
  const start = (current - 1) * pageSize;
  onProgress?.('images');
  const pageRows = await attachCompareImages(rows.slice(start, start + pageSize), search);

  return {
    stats: { ...catalog.stats, detailsMismatch: detailsReady ? details.size : null },
    counts,
    detailsReady,
    detailDiffs: DETAIL_GROUPS
      .filter((group) => groupCounts[group.key])
      .map((group) => ({ key: group.key, label: group.label, count: groupCounts[group.key] })),
    priceDiffs,
    total,
    page: current,
    limit: pageSize,
    totalPages,
    rows: pageRows.map((row) => ({ ...row, details: detailsOf(row) })),
    errors,
    cachedAt: catalog.at,
  };
}
