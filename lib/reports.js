import { ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import { getStoreDb } from '@/lib/mongo';
import { STORES, resolveStoreIds } from '@/lib/stores';
import { dubaiInput, fromDubaiInput } from '@/lib/manifestRange';
import { orderProductIds, orderReportLines } from '@/lib/manifest';
import { buildDailyOrderOutcomeSummary, buildLocationOrderSummary, buildOrderExcelWorkbook } from '@/lib/orderReportExcel';
import { when } from '@/lib/format';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MAX_ORDERS = 30000;
const DEFERRED = new Set(['STRIPE', 'TAMARA', 'TABBY', 'CARD', 'VAULTSPAY']);
const text = (value) => String(value ?? '').trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const round = (value) => Math.round(num(value) * 100) / 100;
const upper = (value) => text(value).toUpperCase();

const PAYMENT_TITLES = { COD: 'Cash on delivery', CARD: 'Credit / Debit Card', TABBY: 'Tabby', TAMARA: 'Tamara', WALLET: 'Wallet' };
const STATUS_LABELS = {
  PAYMENT_FAILED: 'Payment Failed', AWAITING_PAYMENT: 'Pending payment', ORDER_PLACED: 'Processing', PROCESSING: 'Processing',
  WAITING_FOR_PICKUP: 'Processing', PICKUP_REQUESTED: 'Processing', SHIPPED: 'Shipped', OUT_FOR_DELIVERY: 'Out for delivery',
  UNDELIVERED: 'Undelivered', DELIVERED: 'Completed', RETURN_REQUESTED: 'Return requested', RETURN_APPROVED: 'Return approved',
  RETURNED: 'Returned', RTO: 'RTO (not collected)', RETURN: 'Return (after delivery)', REPLACEMENT: 'Replacement (after delivery)',
  CANCELLED: 'Cancelled',
};

function paymentMethod(order) {
  const raw = upper(order.paymentMethod || order.payment_method);
  if (!raw) return 'OTHER';
  if (raw.includes('COD') || raw === 'CASH_ON_DELIVERY') return 'COD';
  if (raw.includes('TABBY')) return 'TABBY';
  if (raw.includes('TAMARA')) return 'TAMARA';
  if (raw === 'WALLET') return 'WALLET';
  if (['CARD', 'STRIPE', 'RAZORPAY', 'UPI', 'NETBANKING', 'ONLINE', 'PREPAID', 'VAULTSPAY'].includes(raw) || /CARD|STRIPE|VAULTS/.test(raw)) return 'CARD';
  return raw;
}

function awaiting(order) {
  const status = upper(order.status);
  if (status === 'AWAITING_PAYMENT') return true;
  const paid = order.isPaid === true || text(order.paymentStatus).toLowerCase() === 'paid';
  return !paid && DEFERRED.has(upper(order.paymentMethod)) && status === 'ORDER_PLACED';
}

function isPaid(order) {
  const status = upper(order.status);
  const payment = text(order.paymentStatus).toLowerCase();
  if (awaiting(order) || status === 'REFUNDED' || payment === 'refunded' || payment === 'partially_refunded') return false;
  const method = paymentMethod(order);
  if (method === 'COD') {
    if (status === 'DELIVERED' || order.delhivery?.payment?.is_cod_recovered || order.isPaid === true) return true;
    const events = order.delhivery?.events || [];
    return `${order.delhivery?.current_status || ''} ${events[events.length - 1]?.status || ''}`.toLowerCase().includes('delivered');
  }
  if (method !== 'OTHER') {
    return !['failed', 'payment_failed', 'refunded', 'unpaid', 'pending'].includes(payment) && status !== 'PAYMENT_FAILED';
  }
  return Boolean(order.isPaid);
}

function outcome(order) {
  const status = upper(order.status);
  const payment = text(order.paymentStatus).toLowerCase();
  if (status === 'CANCELLED') return 'Cancelled';
  if (status === 'PAYMENT_FAILED' || payment === 'failed' || payment === 'payment_failed') return 'Failed';
  return isPaid(order) ? 'Success' : 'Pending';
}

function bucket(order) {
  const payment = text(order.paymentStatus).toLowerCase();
  if (upper(order.status) === 'PAYMENT_FAILED' || awaiting(order) || ['failed', 'payment_failed', 'refunded'].includes(payment)) return 'failed';
  return paymentMethod(order) === 'COD' ? 'cod' : 'paidOnline';
}

function location(order) {
  const a = order.shippingAddress || {};
  const parts = [a.district, a.city, a.state, a.country].map((v) => text(v).replace(/\s+/g, ' ')).filter(Boolean);
  return parts.filter((v, i) => parts.findIndex((p) => p.toLowerCase() === v.toLowerCase()) === i).join(', ') || 'Unknown / not provided';
}

function countryCode(country) {
  const value = text(country).toLowerCase();
  if (!value || value === 'ae' || value === 'uae' || value.includes('united arab')) return 'AE';
  if (value.length === 2) return value.toUpperCase();
  if (value.includes('india')) return 'IN';
  if (value.includes('saudi')) return 'SA';
  return value.slice(0, 2).toUpperCase();
}

function parseRange(from, to) {
  const start = fromDubaiInput(from);
  const end = fromDubaiInput(to);
  if (!start || !end) throw new Error('Choose a start and end date and time.');
  if (end <= start) throw new Error('The end time must be after the start time.');
  if (end - start > 367 * DAY) throw new Error('Choose a range of one year or less.');
  return { start, end };
}

async function loadStore(storeId, start, end) {
  const db = await getStoreDb(storeId);
  const createdAt = { $gte: start, $lt: end };
  const [orders, expenses] = await Promise.all([
    db.collection('orders').find({ deletedAt: null, createdAt }).project({
      shortOrderNumber: 1, legacySourceId: 1, createdAt: 1, status: 1, total: 1, shippingFee: 1, codFee: 1,
      paymentMethod: 1, payment_method: 1, paymentStatus: 1, isPaid: 1, orderItems: 1, items: 1,
      shippingAddress: 1, isGuest: 1, guestName: 1, guestEmail: 1, guestPhone: 1, alternatePhoneCode: 1,
      coupon: 1, walletDiscount: 1, 'delhivery.payment.is_cod_recovered': 1, 'delhivery.current_status': 1, 'delhivery.events.status': 1,
    }).sort({ createdAt: -1 }).limit(MAX_ORDERS + 1).toArray(),
    db.collection('marketingexpenses').find({ createdAt }).project({ amount: 1, platform: 1, campaignName: 1, createdAt: 1 }).toArray(),
  ]);
  if (orders.length > MAX_ORDERS) throw new Error('Too many orders in this range. Choose a shorter range.');

  const productIds = [...new Set(orders.flatMap(orderProductIds))];
  const orderIds = orders.map((order) => String(order._id));
  const [products, returns] = await Promise.all([
    productIds.length ? db.collection('products').find({ _id: { $in: productIds.map((id) => new ObjectId(id)) } })
      .project({ name: 1, sku: 1, costPrice: 1, 'zoho.sku': 1, 'attributes.variantType': 1, 'variants.sku': 1, 'variants.price': 1, 'variants.options': 1 }).toArray() : [],
    orderIds.length ? db.collection('returnrequests').find({
      type: 'RETURN', status: { $in: ['REFUND_COMPLETED', 'COMPLETED'] }, orderId: { $in: orderIds },
    }).project({ orderId: 1, 'refund.finalAmount': 1, 'refund.productAmount': 1 }).toArray() : [],
  ]);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const refunds = new Map();
  for (const row of returns) {
    const amount = num(row.refund?.finalAmount ?? row.refund?.productAmount);
    if (amount > 0) refunds.set(String(row.orderId), (refunds.get(String(row.orderId)) || 0) + amount);
  }

  return {
    marketing: expenses.map((e) => ({ storeId, amount: num(e.amount), platform: text(e.platform) || 'OTHER', name: text(e.campaignName), createdAt: e.createdAt })),
    orders: orders.map((order) => {
      const lines = orderReportLines(order, byId);
      const status = upper(order.status);
      const kind = bucket(order);
      const counted = status !== 'CANCELLED' && kind !== 'failed';
      const gross = num(order.total);
      const refund = counted ? refunds.get(String(order._id)) || 0 : 0;
      const revenue = counted ? Math.max(0, gross - Math.min(refund, gross)) : 0;
      const productCost = counted ? lines.reduce((sum, line) => sum + line.cost, 0) : 0;
      const delivery = counted ? Math.max(0, num(order.shippingFee) - num(order.codFee)) : 0;
      const a = order.shippingAddress || {};
      const customer = text(a.name || order.guestName || order.guestEmail || a.email);
      const phoneRaw = text(a.phone || order.guestPhone);
      const code = text(a.phoneCode || order.alternatePhoneCode);
      const method = paymentMethod(order);
      return {
        key: `${storeId}-${order._id}`,
        storeId,
        storeName: STORES[storeId].name,
        orderNumber: text(order.shortOrderNumber || order.legacySourceId),
        createdAt: new Date(order.createdAt),
        status,
        statusLabel: STATUS_LABELS[status] || (isPaid(order) ? 'Completed' : 'Processing'),
        method,
        outcome: outcome(order),
        bucket: kind,
        counted,
        gross,
        refund,
        revenue,
        productCost,
        delivery,
        profit: counted ? revenue - productCost - delivery : 0,
        missingCost: counted && lines.some((line) => line.unitCost <= 0),
        customer,
        phone: phoneRaw && code && !phoneRaw.startsWith('+') ? `${code}${phoneRaw.replace(/^0+/, '')}` : phoneRaw,
        email: text(order.guestEmail || a.email),
        address: [a.street || a.address || a.address1, a.address2].map(text).filter(Boolean).join(', '),
        city: text(a.city || a.district),
        state: text(a.state),
        country: countryCode(a.country || 'United Arab Emirates'),
        location: location(order),
        shippingAddress: a,
        discount: Math.max(0, num(order.coupon?.discountAmount)) + Math.max(0, num(order.walletDiscount)),
        lines,
      };
    }),
  };
}

async function load(store, from, to) {
  const { start, end } = parseRange(from, to);
  const storeIds = resolveStoreIds(store);
  const key = `${storeIds.join(',')}|${from}|${to}`;
  const cache = (globalThis.__reports ||= new Map());
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.value;
  const errors = [];
  const results = await Promise.all(storeIds.map(async (storeId) => {
    try {
      return await loadStore(storeId, start, end);
    } catch (error) {
      errors.push({ storeId, error: error?.message || 'Could not load orders' });
      return { orders: [], marketing: [] };
    }
  }));
  const value = {
    start, end, from, to, storeIds, errors,
    orders: results.flatMap((r) => r.orders).sort((a, b) => b.createdAt - a.createdAt),
    marketing: results.flatMap((r) => r.marketing),
  };
  for (const [k, entry] of cache) if (Date.now() - entry.at > 60 * 1000) cache.delete(k);
  if (!errors.length) cache.set(key, { at: Date.now(), value });
  return value;
}

const dayKey = (date) => dubaiInput(date).slice(0, 10);
const shortDate = (key) => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function periodOf(date, grain) {
  const day = dayKey(date);
  if (grain === 'month') {
    return { key: day.slice(0, 7), label: new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  }
  if (grain === 'week') {
    const d = new Date(`${day}T12:00:00Z`);
    const start = new Date(d.getTime() - d.getUTCDay() * DAY);
    const end = new Date(start.getTime() + 6 * DAY);
    const s = start.toISOString().slice(0, 10);
    return { key: s, label: `${shortDate(s)} – ${shortDate(end.toISOString().slice(0, 10))}` };
  }
  return { key: day, label: shortDate(day) };
}

function salesTotals(orders, marketing) {
  const t = { orders: 0, failed: 0, gross: 0, refunds: 0, revenue: 0, productCost: 0, delivery: 0, marketing: 0, missingCost: 0 };
  for (const o of orders) {
    if (!o.counted) {
      t.failed += 1;
      continue;
    }
    t.orders += 1;
    t.gross += o.gross;
    t.refunds += o.refund;
    t.revenue += o.revenue;
    t.productCost += o.productCost;
    t.delivery += o.delivery;
    if (o.missingCost) t.missingCost += 1;
  }
  t.marketing = marketing.reduce((sum, m) => sum + m.amount, 0);
  t.costs = t.productCost + t.delivery + t.marketing;
  t.profit = t.revenue - t.costs;
  t.margin = t.revenue > 0 ? (t.profit / t.revenue) * 100 : 0;
  t.average = t.orders ? t.revenue / t.orders : 0;
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, round(v)]));
}

function groupBy(list, fn) {
  const map = new Map();
  for (const item of list) {
    const key = fn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

function salesReport(data) {
  const orders = data.orders.filter((o) => o.status !== 'CANCELLED');
  const periods = {};
  for (const grain of ['day', 'week', 'month']) {
    const labels = new Map();
    const keyOf = (date) => {
      const p = periodOf(date, grain);
      labels.set(p.key, p.label);
      return p.key;
    };
    const byOrder = groupBy(orders, (o) => keyOf(o.createdAt));
    const byMarketing = groupBy(data.marketing, (m) => keyOf(m.createdAt));
    periods[grain] = [...labels.keys()].sort().reverse().map((key) => ({
      key, label: labels.get(key), ...salesTotals(byOrder.get(key) || [], byMarketing.get(key) || []),
    }));
  }
  const payments = [['cod', 'COD'], ['paidOnline', 'Payment success'], ['failed', 'Failed']].map(([id, label]) => {
    const list = orders.filter((o) => o.bucket === id);
    return { id, label, orders: list.length, gross: round(list.reduce((s, o) => s + o.gross, 0)), revenue: round(list.reduce((s, o) => s + o.revenue, 0)) };
  });
  const methods = [...groupBy(orders.filter((o) => o.counted), (o) => o.method)].map(([method, list]) => ({
    method: PAYMENT_TITLES[method] || method, orders: list.length, revenue: round(list.reduce((s, o) => s + o.revenue, 0)),
  })).sort((a, b) => b.revenue - a.revenue);
  const marketing = [...groupBy(data.marketing, (m) => m.platform)].map(([platform, list]) => ({
    platform, amount: round(list.reduce((s, m) => s + m.amount, 0)),
  })).sort((a, b) => b.amount - a.amount);
  const stores = data.storeIds.map((storeId) => ({
    storeId, storeName: STORES[storeId].name,
    ...salesTotals(orders.filter((o) => o.storeId === storeId), data.marketing.filter((m) => m.storeId === storeId)),
  }));
  return { totals: salesTotals(orders, data.marketing), periods, payments, methods, marketing, stores, orders };
}

function productReport(data) {
  const map = new Map();
  for (const o of data.orders) {
    if (!o.counted) continue;
    for (const line of o.lines) {
      const sku = line.productSku;
      const key = sku ? sku.toLowerCase() : `${o.storeId}:${line.productId || line.product}`;
      if (!map.has(key)) map.set(key, { key, sku, name: line.productName, units: 0, orders: new Set(), revenue: 0, cost: 0, store1920: 0, hamody: 0, missingCost: false });
      const row = map.get(key);
      row.units += line.quantity;
      row[o.storeId] += line.quantity;
      row.orders.add(o.key);
      row.revenue += num(line.lineTotal);
      row.cost += line.cost;
      if (line.unitCost <= 0) row.missingCost = true;
    }
  }
  return [...map.values()].map((r) => ({
    ...r, orders: r.orders.size, revenue: round(r.revenue), cost: round(r.cost), profit: round(r.revenue - r.cost),
  })).sort((a, b) => b.revenue - a.revenue);
}

function ordersReport(data, filters) {
  const orders = data.orders.filter((o) => (!filters.outcome || o.outcome === filters.outcome) && (!filters.method || o.method === filters.method));
  const range = { fromDate: data.from.slice(0, 10), fromTime: data.from.slice(11), toDate: data.to.slice(0, 10), toTime: data.to.slice(11) };
  const { dailyRows, totals } = buildDailyOrderOutcomeSummary(orders, (o) => o.outcome, range, (o) => o.method);
  const locations = buildLocationOrderSummary(orders, (o) => o.outcome, (o) => o.method);
  const count = (fn) => [...groupBy(orders, fn)].map(([label, list]) => ({ label, count: list.length, amount: round(list.reduce((s, o) => s + o.gross, 0)) })).sort((a, b) => b.count - a.count);
  return {
    orders, dailyRows, locations,
    totals: { ...totals, amount: round(orders.reduce((s, o) => s + o.gross, 0)) },
    statuses: count((o) => o.statusLabel),
    methods: count((o) => PAYMENT_TITLES[o.method] || o.method),
    methodOptions: [...new Set(data.orders.map((o) => o.method))].sort().map((value) => ({ value, label: PAYMENT_TITLES[value] || value })),
    stores: data.storeIds.map((storeId) => {
      const list = orders.filter((o) => o.storeId === storeId);
      return { storeId, storeName: STORES[storeId].name, ...buildDailyOrderOutcomeSummary(list, (o) => o.outcome, {}, (o) => o.method).totals };
    }),
  };
}

function orderRow(o) {
  return {
    key: o.key, storeId: o.storeId, storeName: o.storeName, orderNumber: o.orderNumber, createdAt: o.createdAt,
    status: o.status, statusLabel: o.statusLabel, method: PAYMENT_TITLES[o.method] || o.method, outcome: o.outcome,
    bucket: o.bucket, counted: o.counted, customer: o.customer, location: o.location, missingCost: o.missingCost,
    units: o.lines.reduce((s, l) => s + l.quantity, 0),
    gross: round(o.gross), refund: round(o.refund), revenue: round(o.revenue), productCost: round(o.productCost),
    delivery: round(o.delivery), profit: round(o.profit),
  };
}

function paginate(list, page, size = 20) {
  const totalPages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(totalPages, Math.max(1, Number(page) || 1));
  return { rows: list.slice((current - 1) * size, current * size), page: current, totalPages, total: list.length };
}

function search(list, q, fields) {
  const query = text(q).toLowerCase();
  return query ? list.filter((item) => fields.some((f) => text(item[f]).toLowerCase().includes(query))) : list;
}

export async function getReport({ type, store, from, to, page, q, outcome: result, method, sort, refresh }) {
  if (refresh) globalThis.__reports?.clear();
  const data = await load(store, from, to);
  const base = { from: data.start, to: data.end, errors: data.errors };
  if (type === 'orders') {
    const { orders, locations, ...rest } = ordersReport(data, { outcome: result, method });
    const paged = paginate(search(orders, q, ['orderNumber', 'customer', 'phone', 'location']), page);
    return { ...base, ...rest, locations: locations.slice(0, 25), locationCount: locations.length, ...paged, rows: paged.rows.map(orderRow) };
  }
  if (type === 'products') {
    const all = productReport(data);
    const list = search(all, q, ['name', 'sku']);
    const field = ['units', 'orders', 'revenue', 'profit'].includes(sort) ? sort : 'revenue';
    list.sort((a, b) => b[field] - a[field]);
    return {
      ...base,
      totals: {
        products: all.length,
        units: all.reduce((s, r) => s + r.units, 0),
        revenue: round(all.reduce((s, r) => s + r.revenue, 0)),
        profit: round(all.reduce((s, r) => s + r.profit, 0)),
      },
      ...paginate(list, page),
    };
  }
  const { orders, ...rest } = salesReport(data);
  const paged = paginate(search(orders, q, ['orderNumber', 'customer']), page);
  return { ...base, ...rest, ...paged, rows: paged.rows.map(orderRow) };
}

const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function addSheet(workbook, name, columns, rows) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map(([header, width, money]) => ({ header, width, style: money ? { numFmt: '#,##0.00' } : {} }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = fill('FF1E293B');
  header.height = 22;
  header.alignment = { vertical: 'middle' };
  for (const row of rows) sheet.addRow(row);
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return sheet;
}

const stamp = (date) => new Date(new Date(date).getTime() + 4 * HOUR).toISOString().slice(0, 19).replace('T', ' ');

export async function buildReportWorkbook({ type, store, from, to, outcome: result, method }) {
  const data = await load(store, from, to);
  if (data.errors.length) throw new Error(`${STORES[data.errors[0].storeId].name} could not be loaded: ${data.errors[0].error}`);
  const stores = data.storeIds.map((id) => STORES[id].name).join(' + ');
  const period = `${stores} · ${when(data.start)} – ${when(data.end)} (Dubai time)`;

  if (type === 'orders') {
    const { orders } = ordersReport(data, { outcome: result, method });
    const detailHeaders = ['Store', 'Order Number', 'Order Status', 'Order Date', 'First Name (Billing)', 'Last Name (Billing)',
      'Address 1&2 (Billing)', 'City (Billing)', 'State Code (Billing)', 'Country Code (Billing)', 'Email (Billing)', 'Phone (Billing)',
      'Country Code (Shipping)', 'Payment Method Title', 'Failed or Success', 'Order Total Amount', 'SKU', 'Item #', 'Item Name',
      'Bundle / Variant', 'Quantity (- Refund)', 'Item Cost', 'Discount'];
    const detailRows = orders.flatMap((o) => {
      const a = o.shippingAddress;
      const parts = o.customer.split(/\s+/).filter(Boolean);
      const first = text(a.firstName || a.first_name || a.billingFirstName) || parts[0] || '';
      const last = text(a.lastName || a.last_name || a.billingLastName) || parts.slice(1).join(' ');
      const head = [o.storeName, o.orderNumber, o.statusLabel, stamp(o.createdAt), first, last, o.address, o.city, o.state, o.country,
        o.email, o.phone, o.country, PAYMENT_TITLES[o.method] || o.method, o.outcome, round(o.gross)];
      return (o.lines.length ? o.lines : [null]).map((line, i) => [
        ...head, line?.sku || '', line ? i + 1 : '', line?.product || '', line?.bundleLabel || '',
        line ? line.quantity : '', line ? round(line.price) : '', i === 0 && o.discount > 0 ? round(o.discount) : '',
      ]);
    });
    return buildOrderExcelWorkbook({
      orders, detailRows, detailHeaders,
      resolvePaymentResult: (o) => o.outcome,
      resolvePaymentMethod: (o) => o.method,
      periodLabel: `${period}. Daily rows group orders from 10:00 AM to 10:00 AM next day.`,
      fromDate: from.slice(0, 10), fromTime: from.slice(11), toDate: to.slice(0, 10), toTime: to.slice(11),
    });
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HAM Store Hub';
  if (type === 'products') {
    addSheet(workbook, 'Product sales', [
      ['SKU', 18], ['Product', 50], ['Units', 10], ['Store1920 units', 16], ['Hamody units', 14], ['Orders', 10],
      ['Sales', 14, true], ['Product cost', 14, true], ['Gross profit', 14, true], ['Cost missing', 13],
    ], productReport(data).map((r) => [r.sku, r.name, r.units, r.store1920, r.hamody, r.orders, r.revenue, r.cost, r.profit, r.missingCost ? 'Yes' : '']));
  } else {
    const report = salesReport(data);
    const metrics = [['Orders', 'orders'], ['Failed orders', 'failed'], ['Gross revenue', 'gross', true], ['Refunds', 'refunds', true],
      ['Net revenue', 'revenue', true], ['Product cost', 'productCost', true], ['Delivery cost', 'delivery', true],
      ['Marketing cost', 'marketing', true], ['Total costs', 'costs', true], ['Profit', 'profit', true], ['Margin %', 'margin', true]];
    const cols = (first) => [[first, 28], ...metrics.map(([label, , money]) => [label, 15, money])];
    const vals = (label, t) => [label, ...metrics.map(([, k]) => t[k])];
    const summary = addSheet(workbook, 'Summary', cols('Store'), [vals('Total', report.totals), ...report.stores.map((s) => vals(s.storeName, s))]);
    summary.addRow([]);
    summary.addRow([period]);
    for (const [grain, name] of [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']]) {
      addSheet(workbook, name, cols('Period'), report.periods[grain].map((p) => vals(p.label, p)));
    }
    addSheet(workbook, 'Order profit', [
      ['Store', 12], ['Order Number', 14], ['Date', 20], ['Status', 16], ['Payment', 20], ['Included', 10],
      ['Gross', 12, true], ['Refund', 12, true], ['Net revenue', 13, true], ['Product cost', 13, true], ['Delivery cost', 13, true], ['Profit', 12, true],
    ], report.orders.map((o) => [o.storeName, o.orderNumber, stamp(o.createdAt), o.statusLabel, PAYMENT_TITLES[o.method] || o.method,
      o.counted ? 'Yes' : 'No', round(o.gross), round(o.refund), round(o.revenue), round(o.productCost), round(o.delivery), round(o.profit)]));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
