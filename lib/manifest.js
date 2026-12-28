import { ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import { getStoreDb } from '@/lib/mongo';
import { STORES, resolveStoreIds } from '@/lib/stores';
import { shipmentSummary } from '@/lib/courier';
import { fromDubaiInput } from '@/lib/manifestRange';
import { when } from '@/lib/format';

const MAX_ORDERS = 2000;
const EXCLUDED = ['CANCELLED', 'CANCELED', 'REFUNDED', 'PAYMENT_FAILED', 'TRASH', 'DELETED'];
const META = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle']);
const text = (value) => String(value ?? '').trim();

function dateOf(...values) {
  for (const value of values) {
    if (!value) continue;
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function options(raw) {
  const next = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) next[key] = typeof value === 'string' ? value.trim() : value;
  }
  const label = text(next.optionLabel);
  if (!text(next.option) && label && !selectionKeys(next).some((key) => key !== 'option')) {
    next.option = label;
    next.optionLabel = 'Option';
  }
  return next;
}

function selectionKeys(opts = {}) {
  return Object.keys(opts || {}).filter((key) => !META.has(key) && text(opts[key]) !== '');
}

const hasBundle = (variant) => Boolean(variant?.options && (variant.options.bundleQty || variant.options.bundleQty === 0));
const isMatrix = (variant) => hasBundle(variant) && selectionKeys(variant.options).length > 0;
const isBulk = (variant) => hasBundle(variant) && !isMatrix(variant);

function bundleMode(product) {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const type = text(product?.attributes?.variantType);
  if (type === 'simple' || type === 'variants') return 'none';
  if (type === 'bulk_bundles') return 'bulk';
  if (type === 'variant_bundles') return variants.some((v) => Number(v?.options?.bundleQty) > 0) ? 'matrix' : 'none';
  const withBundle = variants.filter((v) => v?.options?.bundleQty != null && v.options.bundleQty !== '');
  if (!withBundle.length) return 'none';
  const tiers = new Map();
  for (const v of withBundle) {
    const qty = Number(v.options.bundleQty);
    if (!(qty > 0)) continue;
    const key = selectionKeys(v.options).map((k) => `${k}:${text(v.options[k])}`).sort().join('|') || '__base__';
    if (!tiers.has(key)) tiers.set(key, new Set());
    tiers.get(key).add(qty);
  }
  for (const set of tiers.values()) if (set.size > 1) return 'matrix';
  if (tiers.size > 1) {
    if (withBundle.some((v) => text(v.options.color) || text(v.options.size))) return 'matrix';
    const values = withBundle.map((v) => Number(v.options.bundleQty)).filter((q) => q > 0);
    return new Set(values).size === values.length ? 'bulk' : 'matrix';
  }
  return 'bulk';
}

function merchandise(order) {
  let total = Number(order.total || 0) - Number(order.shippingFee || 0) + Number(order.walletDiscount || 0);
  const discount = Number(order.coupon?.discount || 0);
  if (discount > 0) {
    if (text(order.coupon?.discountType).toLowerCase() === 'percentage') {
      if (discount < 100) total /= 1 - discount / 100;
    } else total += discount;
  }
  return Math.max(0, total);
}

function bundleUnits(item, product, order, items) {
  const stored = Number(item.bundleUnits);
  if (stored > 0) return stored;
  const fromOptions = Number(item.variantOptions?.bundleQty);
  if (fromOptions > 0) return fromOptions;
  const label = text(item.variantOptions?.title || item.variantOptions?.bundleTitle || item.name);
  const match = label.match(/\b(?:bundle of|buy|pack of)\s+(\d+)\b/i);
  if (match && Number(match[1]) > 0) return Number(match[1]);
  const raw = Math.max(1, Number(item.quantity ?? 1));
  const price = Number(item.price ?? 0);
  if (product) {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    const tiers = bundleMode(product) === 'bulk'
      ? variants.filter((v) => Number(v?.options?.bundleQty) > 0)
      : variants.filter(isBulk);
    if (tiers.length) {
      const byPrice = tiers.find((v) => Math.abs(Number(v.price) - price) < 0.05);
      const inferred = byPrice ? Number(byPrice.options?.bundleQty) || 0
        : tiers.some((v) => Number(v.options?.bundleQty) === raw) ? raw
          : tiers.length === 1 ? Number(tiers[0].options?.bundleQty) || 0 : 0;
      if (inferred > 0) return inferred;
    }
  }
  if (raw > 1 && price && items.length === 1) {
    const paid = merchandise(order);
    if (price * raw > paid * 1.25 && Math.abs(price - paid) <= price * 0.2) return raw;
  }
  return 0;
}

function matchVariant(variants, raw) {
  if (!variants.length) return null;
  const opts = options(raw);
  const keys = selectionKeys(opts);
  const same = (variant) => {
    const other = options(variant?.options);
    return keys.every((key) => String(other[key] || '') === String(opts[key]));
  };
  if (opts.bundleQty != null && opts.bundleQty !== '') {
    if (keys.length) {
      const found = variants.find((v) => Number(v?.options?.bundleQty) === Number(opts.bundleQty) && same(v));
      if (found) return found;
    }
    return variants.find((v) => Number(v?.options?.bundleQty) === Number(opts.bundleQty)) || null;
  }
  const regular = variants.filter((v) => !isBulk(v));
  if (!regular.length) return null;
  return keys.length ? regular.find(same) || null : regular[0];
}

function catalogSku(...values) {
  for (const value of values) {
    const sku = text(value);
    if (sku && !/^[a-fA-F0-9]{24}$/.test(sku)) return sku;
  }
  return '';
}

function variantFields(raw) {
  const opts = options(raw);
  const color = text(opts.color || opts.Colour || opts.Color);
  const size = text(opts.number || opts.Number || opts.no || opts.size || opts.Size);
  let variant = text(opts.title || opts.option);
  if (!variant) {
    const skip = new Set([color, size].filter(Boolean).map((v) => v.toLowerCase()));
    const parts = selectionKeys(opts).map((key) => text(opts[key])).filter((v) => !skip.has(v.toLowerCase()));
    if (opts.bundleQty != null && opts.bundleQty !== '') {
      parts.push(Number(opts.bundleQty) > 1 ? `Bundle of ${opts.bundleQty}` : `Bundle ${opts.bundleQty}`);
    }
    variant = parts.join(' · ');
  }
  return { variant, color, size };
}

function lineItems(order) {
  if (Array.isArray(order.orderItems) && order.orderItems.length) return order.orderItems;
  if (Array.isArray(order.items)) return order.items;
  if (typeof order.items === 'string') {
    try {
      const parsed = JSON.parse(order.items);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function productIdOf(item) {
  const value = item?.productId?._id || item?.productId;
  return value ? String(value) : '';
}

function manifestLine(item, product, order, items) {
  const units = bundleUnits(item, product, order, items);
  const raw = Math.max(1, Number(item.quantity ?? item.qty ?? 1));
  let packs = raw;
  if (units > 0) {
    if (raw === units) packs = 1;
    else if (raw > units && raw % units === 0) packs = raw / units;
  }
  const quantity = units > 0 ? units * packs : packs;
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const matched = matchVariant(variants, item.variantOptions || {});
  const bundle = units > 1 || Number(item.variantOptions?.bundleQty) > 1 || isBulk(matched);
  const matrix = product && bundleMode(product) === 'matrix' && Number(item.variantOptions?.bundleQty) > 0;
  let name = text(item.name || item.productName || item.title || product?.name) || 'Item';
  if (units > 1 && !matrix && !/bundle of\s+\d+/i.test(name)) name = `${name} Bundle of ${units}`;
  return {
    product: name,
    ...variantFields(item.variantOptions || item.options || (units > 0 ? { bundleQty: units } : {})),
    quantity,
    sku: catalogSku(
      bundle ? '' : matched?.sku,
      item.sku,
      item.variantSku,
      item.SKU,
      product?.sku,
      product?.zoho?.sku,
      ...variants.filter((v) => !isBulk(v)).map((v) => v?.sku),
      matched?.sku,
      ...variants.map((v) => v?.sku),
    ),
    lineTotal: Number(item.price ?? item.unitPrice ?? item.salePrice ?? item.lineTotal ?? 0) * packs,
  };
}

function customerName(order) {
  const address = order.shippingAddress || {};
  return [order.isGuest ? order.guestName : '', address.name, order.guestName, order.guestEmail, address.email, order.guestPhone, address.phone]
    .map(text).find(Boolean) || '';
}

function customerPhone(order) {
  const address = order.shippingAddress || {};
  const raw = text(address.phone || order.guestPhone || order.alternatePhone);
  const code = text(address.phoneCode || order.alternatePhoneCode);
  if (raw && code && !raw.startsWith('+') && !raw.startsWith(code.replace('+', ''))) {
    const digits = raw.replace(/\D/g, '');
    const codeDigits = code.replace(/\D/g, '');
    if (digits && codeDigits && !digits.startsWith(codeDigits)) return `${code} ${raw}`;
  }
  return raw;
}

function sentInfo(storeId, order) {
  const shipment = shipmentSummary(storeId, order);
  if (shipment.provider === 'nextdrop') {
    const n = order.nextdrop || {};
    if (n.cancelledAt && !n.processed) return null;
    return { provider: 'nextdrop', courier: 'Next Drop', awb: shipment.awb, status: shipment.liveStatus, sentAt: dateOf(n.processedAt, n.lastStatusSyncAt, n.lastEventAt, order.createdAt) };
  }
  if (shipment.provider === 'waslah') {
    const w = order.waslah || {};
    return { provider: 'waslah', courier: 'Waslah', awb: shipment.awb, status: shipment.liveStatus, sentAt: dateOf(w.pickupRequestedAt, order.pickupRequestedAt, w.processedAt) };
  }
  if (shipment.provider === 'emx') {
    const e = order.emx || {};
    return { provider: 'emx', courier: 'EMX', awb: shipment.awb, status: shipment.liveStatus, sentAt: dateOf(e.processedAt, e.createdAt, order.pickupRequestedAt) };
  }
  return null;
}

export function parseManifestRange(from, to) {
  const start = fromDubaiInput(from);
  const end = fromDubaiInput(to);
  if (!start || !end) throw new Error('Choose a start and end date and time.');
  if (end <= start) throw new Error('The end time must be after the start time.');
  if (end - start > 93 * 24 * 60 * 60 * 1000) throw new Error('Choose a range of 3 months or less.');
  return { start, end };
}

async function storeManifest(storeId, start, end, orderIds = null) {
  const db = await getStoreDb(storeId);
  const range = { $gte: start, $lt: end };
  const fields = ['nextdrop.processedAt', 'nextdrop.lastStatusSyncAt', 'nextdrop.lastEventAt', 'waslah.pickupRequestedAt', 'waslah.processedAt', 'pickupRequestedAt', 'emx.processedAt', 'emx.createdAt'];
  const rows = await db.collection('orders').find(orderIds ? { _id: { $in: orderIds.map((id) => new ObjectId(id)) } } : {
    deletedAt: null,
    fulfillmentKind: { $ne: 'RETURN' },
    'attribution.utmMedium': { $ne: 'return_order' },
    status: { $nin: EXCLUDED },
    $or: [
      ...fields.map((field) => ({ [field]: range })),
      { createdAt: range, 'nextdrop.awbNumber': { $exists: true, $nin: [null, ''] } },
    ],
  }).project({
    shortOrderNumber: 1, status: 1, courier: 1, trackingId: 1, createdAt: 1, pickupRequestedAt: 1,
    shippingAddress: 1, isGuest: 1, guestName: 1, guestEmail: 1, guestPhone: 1, alternatePhone: 1, alternatePhoneCode: 1,
    orderItems: 1, items: 1, total: 1, shippingFee: 1, walletDiscount: 1, coupon: 1, paymentMethod: 1,
    'nextdrop.awbNumber': 1, 'nextdrop.processed': 1, 'nextdrop.processedAt': 1, 'nextdrop.cancelledAt': 1,
    'nextdrop.lastStatusSyncAt': 1, 'nextdrop.lastEventAt': 1, 'nextdrop.currentStatus': 1, 'nextdrop.appStatus': 1,
    'waslah.orderId': 1, 'waslah.emxTrackingNumber': 1, 'waslah.trackingNumber': 1, 'waslah.cancelledAt': 1,
    'waslah.processedAt': 1, 'waslah.pickupRequestedAt': 1, 'waslah.lastSubtagMessage': 1, 'waslah.currentStatus': 1,
    'waslah.appStatus': 1, 'waslah.carrierStatus': 1,
    'emx.awbNumber': 1, 'emx.processed': 1, 'emx.processedAt': 1, 'emx.createdAt': 1, 'emx.currentStatus': 1, 'emx.appStatus': 1,
  }).toArray();

  const sent = rows.map((order) => ({ order, info: sentInfo(storeId, order) }))
    .filter(({ info }) => (orderIds ? Boolean(info) : info?.sentAt && info.sentAt >= start && info.sentAt < end));

  const ids = [...new Set(sent.flatMap(({ order }) => lineItems(order).map(productIdOf)).filter((id) => /^[a-f\d]{24}$/i.test(id)))];
  const products = ids.length ? await db.collection('products').find({ _id: { $in: ids.map((id) => new ObjectId(id)) } })
    .project({ name: 1, sku: 1, 'zoho.sku': 1, 'attributes.variantType': 1, 'variants.sku': 1, 'variants.price': 1, 'variants.options': 1 })
    .toArray() : [];
  const byId = new Map(products.map((product) => [String(product._id), product]));

  return sent.map(({ order, info }) => {
    const items = lineItems(order);
    const lines = items.map((item) => manifestLine(item, byId.get(productIdOf(item)) || null, order, items));
    const orderNumber = text(order.shortOrderNumber);
    const amount = lines.reduce((sum, line) => sum + (Number(line.lineTotal) || 0), 0) || Number(order.total || 0);
    return {
      key: `${storeId}-${order._id}`,
      storeId,
      storeName: STORES[storeId].name,
      orderNumber,
      ...info,
      sentAt: (info.sentAt || new Date()).toISOString(),
      customer: customerName(order),
      phone: customerPhone(order),
      amount: Math.round(amount * 100) / 100,
      lines: lines.length ? lines : [{ product: orderNumber, variant: '', color: '', size: '', quantity: 1, sku: '', lineTotal: amount }],
    };
  });
}

export async function getManifest({ store, courier, from, to }) {
  const { start, end } = parseManifestRange(from, to);
  const errors = [];
  const results = await Promise.all(resolveStoreIds(store).map(async (storeId) => {
    try {
      return await storeManifest(storeId, start, end);
    } catch (error) {
      errors.push({ storeId, error: error?.message || 'Could not load orders' });
      return [];
    }
  }));
  const all = results.flat().sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  const counts = { all: all.length, nextdrop: 0, waslah: 0, emx: 0 };
  for (const order of all) counts[order.provider] += 1;
  const filtered = courier && courier !== 'all' ? all.filter((order) => order.provider === courier) : all;
  return {
    from: start.toISOString(),
    to: end.toISOString(),
    counts,
    truncated: filtered.length > MAX_ORDERS,
    orders: filtered.slice(0, MAX_ORDERS),
    errors,
  };
}

export async function getOrdersManifest(items) {
  const keys = [];
  const byStore = {};
  for (const item of Array.isArray(items) ? items : []) {
    const storeId = text(item?.storeId);
    const orderId = text(item?.orderId);
    if (!Object.hasOwn(STORES, storeId) || !/^[a-f\d]{24}$/i.test(orderId)) continue;
    const key = `${storeId}-${orderId}`;
    if (keys.includes(key)) continue;
    keys.push(key);
    (byStore[storeId] ||= []).push(orderId);
  }
  if (!keys.length) throw new Error('Choose an order.');
  if (keys.length > MAX_ORDERS) throw new Error(`Choose at most ${MAX_ORDERS} orders.`);
  const results = await Promise.all(Object.entries(byStore).map(([storeId, ids]) => storeManifest(storeId, null, null, ids)));
  const found = new Map(results.flat().map((order) => [order.key, order]));
  const orders = keys.map((key) => found.get(key)).filter(Boolean);
  const times = orders.map((order) => order.sentAt).sort();
  const providers = [...new Set(orders.map((order) => order.provider))];
  return {
    from: times[0],
    to: times[times.length - 1],
    courier: providers.length === 1 ? providers[0] : 'all',
    orders,
  };
}

export function orderReportLines(order, productsById) {
  const items = lineItems(order);
  return items.map((item) => {
    const productId = productIdOf(item);
    const product = productsById.get(productId) || null;
    const line = manifestLine(item, product, order, items);
    const units = bundleUnits(item, product, order, items);
    const raw = Math.max(1, Number(item.quantity ?? item.qty ?? 1));
    let packs = raw;
    if (units > 0) {
      if (raw === units) packs = 1;
      else if (raw > units && raw % units === 0) packs = raw / units;
    }
    const matrix = product && bundleMode(product) === 'matrix' && Number(item.variantOptions?.bundleQty) > 0;
    const variant = [line.variant, line.color, line.size].filter(Boolean).join(' · ');
    return {
      ...line,
      productId,
      productName: text(product?.name) || line.product,
      productSku: catalogSku(product?.sku) || line.sku,
      unitCost: Number(product?.costPrice || 0) || 0,
      cost: (Number(product?.costPrice || 0) || 0) * Number(item.quantity || 0),
      price: Number(item.price ?? item.unitPrice ?? item.salePrice ?? 0) || 0,
      bundleLabel: units > 0 && !matrix
        ? `Bundle of ${units} (${packs} pack${packs > 1 ? 's' : ''})`
        : variant ? `Variant: ${variant}` : '',
    };
  });
}

export function orderProductIds(order) {
  return lineItems(order).map(productIdOf).filter((id) => /^[a-f\d]{24}$/i.test(id));
}

const border = (argb) => Object.fromEntries(['top', 'left', 'bottom', 'right'].map((side) => [side, { style: 'thin', color: { argb } }]));
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

export async function buildManifestWorkbook(orders, { layout = 'warehouse', from, to } = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HAM Store Hub';
  workbook.created = new Date();
  const pickup = layout === 'pickup';
  const columns = pickup ? [
    ['Sno', 7, true, true], ['Store', 12, true, true], ['Order ID', 13, true, true], ['Courier', 12, true, true],
    ['Courier Reference', 20, true, true], ['SKU', 18, false, false], ['Shipment Description', 52, false, false],
    ['Quantity', 10, false, true], ['Amount', 12, true, true], ['Sent At', 20, true, true],
  ] : [
    ['Store', 12, true, true], ['Order Number', 14, true, true], ['Courier', 12, true, true], ['Customer Name', 22, true, false],
    ['Customer Phone', 17, true, false], ['Product', 42, false, false], ['Variant', 18, false, false], ['Color', 12, false, true],
    ['Size / Number', 12, false, true], ['Qty', 8, false, true], ['SKU', 16, false, false], ['AWB', 17, true, true], ['Sent At', 20, true, true],
  ];
  const sheet = workbook.addWorksheet(pickup ? 'Pickup' : 'Manifest', { views: [{ state: 'frozen', ySplit: 2 }] });
  sheet.columns = columns.map(([, width]) => ({ width }));
  const lineCount = orders.reduce((sum, order) => sum + order.lines.length, 0);
  const stores = [...new Set(orders.map((order) => order.storeName))].join(' + ');
  sheet.mergeCells(1, 1, 1, columns.length);
  const title = sheet.getCell(1, 1);
  const period = when(from) === when(to) ? when(from) : `${when(from)} – ${when(to)}`;
  title.value = `${stores} ${pickup ? 'Pickup ' : ''}Manifest · ${period} · ${orders.length} order(s) · ${lineCount} product row(s)`;
  title.font = { bold: true, size: 12, name: 'Calibri', color: { argb: 'FF0F172A' } };
  title.alignment = { vertical: 'middle', horizontal: 'left' };
  title.fill = fill('FFE2E8F0');
  sheet.getRow(1).height = 24;

  const header = sheet.getRow(2);
  columns.forEach(([label], index) => {
    const cell = header.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, size: 11, name: 'Calibri', color: { argb: 'FFFFFFFF' } };
    cell.fill = fill('FF1E293B');
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = border('FF334155');
  });
  header.height = 26;

  let rowIndex = 3;
  orders.forEach((order, index) => {
    const first = rowIndex;
    const sent = when(order.sentAt);
    order.lines.forEach((line, lineIndex) => {
      const values = pickup
        ? [index + 1, order.storeName, order.orderNumber, order.courier, order.awb, line.sku, line.product, line.quantity, order.amount || '', sent]
        : [order.storeName, order.orderNumber, order.courier, order.customer, order.phone, line.product, line.variant, line.color, line.size, line.quantity, line.sku, order.awb, sent];
      const row = sheet.getRow(rowIndex);
      columns.forEach(([, , shared, center], col) => {
        const cell = row.getCell(col + 1);
        if (!shared || lineIndex === 0) cell.value = values[col] ?? '';
        cell.font = { name: 'Calibri', size: 11, color: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: center ? 'center' : 'left', wrapText: !center };
        cell.border = border('FFE2E8F0');
        if (index % 2 === 1) cell.fill = fill('FFF8FAFC');
      });
      rowIndex += 1;
    });
    if (order.lines.length > 1) {
      columns.forEach(([, , shared], col) => {
        if (shared) sheet.mergeCells(first, col + 1, rowIndex - 1, col + 1);
      });
    }
  });
  sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: columns.length } };
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:2' };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
