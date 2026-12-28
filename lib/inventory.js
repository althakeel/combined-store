import { ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS, resolveStoreIds } from '@/lib/stores';
import { invalidateCompareCache } from '@/lib/compareCache';
import { image, saveProductCosts, suppliers } from '@/lib/productCost';
import { updateProduct } from '@/lib/productWrite';
import { recordSharedStock, syncSharedStock, withStockLock } from '@/lib/crossStoreStock';
import { progressBus } from '@/lib/progressBus';
import { invalidateCostCatalog } from '@/lib/productCost';

const HISTORY = 'inventoryhistories';
const WAREHOUSE = 'hubwarehouseitems';
const ACTOR = 'HAM Store Hub';
const DEFAULT_LOW = 4;
const TTL = 60 * 1000;
const cache = globalThis.__inventoryCatalog || (globalThis.__inventoryCatalog = { at: 0, rows: null, errors: [], pending: null });

const META_KEYS = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle']);
const PACK_LABEL_TITLE = /^(buy\s*)?\d+$|^(bundle(\s+of)?|qty)\s*\d+$/i;
const PACK_LABEL_SUFFIX = /\s*[·|/\-–—]\s*(bundle(\s+of)?\s*\d+|buy\s*\d+|qty\s*\d+)\s*$/i;
const PACK_LABEL_TRAILING = /\s+(bundle(\s+of)?\s*\d+|buy\s*\d+|qty\s*\d+)\s*$/i;

const TEXT_DETAILS = ['barcode', 'brand', 'supplierName', 'hsCode', 'originCountry'];
const NUMBER_DETAILS = ['costPrice', 'shippingWeightKg', 'lengthCm', 'widthCm', 'heightCm'];
const BOOL_DETAILS = ['published', 'fastDelivery', 'freeShippingEligible'];

const PROJECTION = {
  name: 1, sku: 1, slug: 1, price: 1, minVariantPrice: 1, costPrice: 1, brand: 1, supplierName: 1, supplierNames: 1,
  stockQuantity: 1, inStock: 1, published: 1, soldCount: 1, stockUpdatedAt: 1, hasVariants: 1,
  barcode: 1, 'attributes.barcode': 1, hsCode: 1, originCountry: 1, shippingWeightKg: 1, lengthCm: 1, widthCm: 1, heightCm: 1,
  fastDelivery: 1, freeShippingEligible: 1, advertisementEnabled: 1, storeId: 1, 'zoho.locationName': 1,
  'variants.sku': 1, 'variants.title': 1, 'variants.name': 1, 'variants.stock': 1, 'variants.stockQuantity': 1,
  'variants.quantity': 1, 'variants.inventory': 1, 'variants.qty': 1, 'variants.options': 1,
};

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const text = (value) => String(value ?? '').trim();
const skuKey = (value) => text(value).toLowerCase();
const compact = (value) => text(value).toLowerCase().replace(/[\s\-_./#]/g, '');
const has = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const iso = (value) => (value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toISOString() : null);
const validId = (id) => /^[a-f\d]{24}$/i.test(text(id));
const barcodeOf = (product) => text(product?.barcode || product?.attributes?.barcode);

function variantStock(variant) {
  const primary = Number(variant?.stock);
  if (Number.isFinite(primary)) return primary;
  for (const value of [variant?.stockQuantity, variant?.quantity, variant?.inventory, variant?.qty]) {
    if (Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}

const isPack = (variant) => num(variant?.options?.bundleQty) > 0;

function signature(options = {}) {
  const stripped = text(options?.title).replace(PACK_LABEL_SUFFIX, '').replace(PACK_LABEL_TRAILING, '').trim();
  const normalized = { ...options, title: stripped && !PACK_LABEL_TITLE.test(stripped) ? stripped : '' };
  return Object.keys(normalized)
    .filter((key) => !META_KEYS.has(key) && text(normalized[key]) !== '')
    .sort()
    .map((key) => `${key}:${text(normalized[key])}`)
    .join('|');
}

function variantLabel(variant, index) {
  const options = variant?.options || {};
  const parts = Object.keys(options)
    .filter((key) => !META_KEYS.has(key) && key !== 'title' && text(options[key]))
    .map((key) => text(options[key]));
  const label = parts.join(' / ') || text(options.title) || text(variant?.title || variant?.name) || text(variant?.sku) || `Option ${index + 1}`;
  return label.replace(/&amp;/g, '&').replace(/"/g, '');
}

// A pool is one physical stock count. Bundle packs of the same option share a pool.
function stockPools(product) {
  const productStock = Math.max(0, num(product.stockQuantity));
  const variants = product.hasVariants && Array.isArray(product.variants) ? product.variants : [];
  const single = (stock, indexes) => ({ shared: true, stock, pools: [{ key: 'main', label: 'Stock', sku: text(product.sku), stock, indexes }] });
  if (!variants.length) return single(productStock, []);

  const packs = variants.filter(isPack);
  const pools = [];
  const bySignature = new Map();
  variants.forEach((variant, index) => {
    const stock = Math.max(0, variantStock(variant));
    if (packs.length && !isPack(variant)) return;
    if (isPack(variant)) {
      const sig = signature(variant.options);
      const existing = bySignature.get(sig);
      if (existing) {
        existing.indexes.push(index);
        existing.stock = Math.min(existing.stock, stock);
        return;
      }
      const pool = { key: `pack:${sig}`, label: variantLabel(variant, index), sku: text(variant.sku), stock, indexes: [index] };
      bySignature.set(sig, pool);
      pools.push(pool);
      return;
    }
    pools.push({ key: `v:${index}`, label: variantLabel(variant, index), sku: text(variant.sku), stock, indexes: [index] });
  });

  if (pools.length === 1) return single(packs.length ? productStock : pools[0].stock, variants.map((_, i) => i));
  if (packs.length && product.inStock === false && productStock <= 0) pools.forEach((pool) => { pool.stock = 0; });
  return { shared: false, stock: pools.reduce((sum, pool) => sum + pool.stock, 0), pools };
}

function side(product) {
  const model = stockPools(product);
  return {
    id: String(product._id),
    name: text(product.name),
    stock: model.stock,
    inStock: product.inStock !== false,
    published: product.published !== false,
    price: num(product.price || product.minVariantPrice),
    cost: num(product.costPrice),
    sold: num(product.soldCount),
    ad: product.advertisementEnabled === true,
    stockUpdatedAt: iso(product.stockUpdatedAt),
    pools: model.shared ? [] : model.pools.map(({ key, label, sku, stock }) => ({ key, label, sku, stock })),
    details: {
      barcode: barcodeOf(product),
      brand: text(product.brand),
      supplierName: suppliers(product)[0] || '',
      hsCode: text(product.hsCode),
      originCountry: text(product.originCountry),
      costPrice: num(product.costPrice),
      shippingWeightKg: num(product.shippingWeightKg),
      lengthCm: num(product.lengthCm),
      widthCm: num(product.widthCm),
      heightCm: num(product.heightCm),
      published: product.published !== false,
      fastDelivery: Boolean(product.fastDelivery),
      freeShippingEligible: Boolean(product.freeShippingEligible),
    },
  };
}

const metaKeyFor = (sku, key) => (sku ? `sku:${skuKey(sku)}` : `id:${key}`);

function makeRow(a, b, warehouse) {
  const main = a || b;
  const key = `${a ? a._id : ''}|${b ? b._id : ''}`;
  const sku = text(main.sku);
  const store1920 = a ? side(a) : null;
  const hamody = b ? side(b) : null;
  const meta = warehouse.get(metaKeyFor(sku, key)) || {};
  const row = {
    key,
    sku,
    name: text(main.name),
    brand: text(a?.brand || b?.brand),
    barcode: barcodeOf(a) || barcodeOf(b),
    suppliers: [...new Set([...(a ? suppliers(a) : []), ...(b ? suppliers(b) : [])])],
    sharedStock: Boolean(a && b && sku && text(a.sku) === text(b.sku) && !store1920.ad && !hamody.ad),
    store1920,
    hamody,
    location: meta.location !== undefined ? text(meta.location) : text(main.zoho?.locationName),
    reorderLevel: meta.reorderLevel ?? null,
    notes: text(meta.notes),
    stock: (store1920 || hamody).stock,
    sold: (store1920?.sold || 0) + (hamody?.sold || 0),
    stockUpdatedAt: [store1920?.stockUpdatedAt, hamody?.stockUpdatedAt].filter(Boolean).sort().pop() || null,
  };
  const variantSkus = [a, b].flatMap((p) => (Array.isArray(p?.variants) ? p.variants.map((v) => text(v?.sku)) : []));
  row.skus = [...new Set([sku, ...variantSkus].filter(Boolean))];
  row.search = [store1920?.name, hamody?.name, row.brand, row.barcode, row.location, ...row.suppliers, ...row.skus].join(' ').toLowerCase();
  return row;
}

function pairRows(store1920, hamody, warehouse) {
  const bySku = new Map();
  for (const product of hamody) {
    const key = skuKey(product.sku);
    if (!key) continue;
    if (!bySku.has(key)) bySku.set(key, []);
    bySku.get(key).push(product);
  }
  const used = new Set();
  const rows = [];
  const storeCount = new Map();
  for (const product of store1920) {
    const key = skuKey(product.sku);
    if (key) storeCount.set(key, (storeCount.get(key) || 0) + 1);
  }
  const score = (a) => {
    const key = skuKey(a.sku);
    if ((storeCount.get(key) || 0) < 2) return 0;
    const list = bySku.get(key) || [];
    return (list.some((c) => text(a.slug) && text(c.slug) === text(a.slug)) ? 4 : 0)
      + (list.some((c) => num(c.stockQuantity) === num(a.stockQuantity)) ? 1 : 0)
      + (list.some((c) => text(c.name).toLowerCase() === text(a.name).toLowerCase()) ? 2 : 0);
  };
  const sorted = [...store1920].sort((x, y) => score(y) - score(x) || Number(y.published !== false) - Number(x.published !== false));
  for (const a of sorted) {
    const candidates = (bySku.get(skuKey(a.sku)) || []).filter((c) => !used.has(String(c._id)));
    const b = candidates.find((c) => text(a.slug) && text(c.slug) === text(a.slug))
      || candidates.find((c) => text(c.name).toLowerCase() === text(a.name).toLowerCase())
      || candidates.find((c) => c.published !== false) || candidates[0] || null;
    if (b) used.add(String(b._id));
    rows.push(makeRow(a, b, warehouse));
  }
  for (const b of hamody) if (!used.has(String(b._id))) rows.push(makeRow(null, b, warehouse));
  return rows;
}

async function loadWarehouse() {
  const db = await getStoreDb('store1920');
  const docs = await db.collection(WAREHOUSE).find({}).toArray();
  return new Map(docs.map((doc) => [doc._id, doc]));
}

const bus = progressBus('inventory');
const collator = new Intl.Collator();
const numeric = new Intl.Collator(undefined, { numeric: true });

async function catalog(force = false, onProgress) {
  if (!force && cache.rows && Date.now() - cache.at < TTL) {
    onProgress?.('load', STORE_IDS.length, STORE_IDS.length);
    return cache;
  }
  onProgress?.('load', 0, STORE_IDS.length);
  return bus.follow(onProgress, loadCatalog);
}

function loadCatalog() {
  if (cache.pending) return cache.pending;
  cache.pending = (async () => {
    const errors = [];
    let done = 0;
    const [lists, warehouse] = await Promise.all([
      Promise.all(STORE_IDS.map(async (storeId) => {
        try {
          const db = await getStoreDb(storeId);
          return await db.collection('products').find({}, { projection: PROJECTION }).batchSize(10000).toArray();
        } catch (error) {
          errors.push({ storeId, error: error?.message || 'Could not load products' });
          return [];
        } finally {
          bus.send('load', ++done, STORE_IDS.length);
        }
      })),
      loadWarehouse().catch(() => new Map()),
    ]);
    bus.send('match');
    cache.rows = pairRows(lists[0], lists[1], warehouse);
    cache.errors = errors;
    cache.at = errors.length ? 0 : Date.now();
    return cache;
  })().finally(() => { cache.pending = null; });
  return cache.pending;
}

const lowLimit = (row, threshold) => (row.reorderLevel ?? threshold);
const sideFor = (row, storeId) => (storeId === 'all' ? row.store1920 || row.hamody : row[storeId]);
const stockFor = (row, storeId) => sideFor(row, storeId)?.stock ?? 0;
const differs = (row) => Boolean(row.store1920 && row.hamody && row.store1920.stock !== row.hamody.stock);

function statusOf(row, storeId, threshold) {
  const stock = stockFor(row, storeId);
  if (stock <= 0) return 'out';
  if (stock <= lowLimit(row, threshold)) return 'low';
  return 'in';
}

function valueOf(row, storeId) {
  const s = sideFor(row, storeId);
  if (!s) return { cost: 0, retail: 0 };
  const cost = s.cost || row.store1920?.cost || row.hamody?.cost || 0;
  return { cost: s.stock * cost, retail: s.stock * s.price };
}

async function filtered(params = {}, onProgress) {
  const force = params.refresh === '1';
  if (force) {
    onProgress?.('load', 0, STORE_IDS.length);
    await syncSharedStock().catch((error) => console.error('Cross-store stock sync failed', error));
  }
  const { rows, errors } = await catalog(force, onProgress);
  onProgress?.('match');
  const storeId = STORE_IDS.includes(params.store) ? params.store : 'all';
  const low = Number(params.low);
  const threshold = text(params.low) !== '' && Number.isFinite(low) ? Math.max(0, Math.floor(low)) : DEFAULT_LOW;
  const q = text(params.q).toLowerCase();
  const qCompact = compact(q);
  const inStore = rows.filter((row) => storeId === 'all' || row[storeId]);
  const scoped = inStore.filter((row) => {
    if (params.brand && row.brand.toLowerCase() !== text(params.brand).toLowerCase()) return false;
    if (params.supplier === '__none' && row.suppliers.length) return false;
    if (params.supplier && params.supplier !== '__none' && !row.suppliers.some((s) => s.toLowerCase() === text(params.supplier).toLowerCase())) return false;
    if (params.location && row.location !== params.location) return false;
    if (params.listing === 'live' && !sideFor(row, storeId).published) return false;
    if (params.listing === 'draft' && sideFor(row, storeId).published) return false;
    if (!q) return true;
    return row.search.includes(q) || (qCompact.length >= 2 && row.skus.some((sku) => compact(sku).includes(qCompact)));
  });

  const stats = { products: scoped.length, units: 0, in: 0, low: 0, out: 0, differs: 0, costValue: 0, retailValue: 0 };
  for (const row of scoped) {
    stats[statusOf(row, storeId, threshold)] += 1;
    stats.units += stockFor(row, storeId);
    if (differs(row)) stats.differs += 1;
    const value = valueOf(row, storeId);
    stats.costValue += value.cost;
    stats.retailValue += value.retail;
  }

  const filter = params.filter || 'all';
  const list = scoped.filter((row) => {
    if (filter === 'differs') return differs(row);
    if (['in', 'low', 'out'].includes(filter)) return statusOf(row, storeId, threshold) === filter;
    return true;
  });

  const sorters = {
    name: (a, b) => collator.compare(a.name, b.name),
    sku: (a, b) => numeric.compare(a.sku, b.sku),
    stock_asc: (a, b) => stockFor(a, storeId) - stockFor(b, storeId),
    stock_desc: (a, b) => stockFor(b, storeId) - stockFor(a, storeId),
    sold: (a, b) => b.sold - a.sold,
    updated: (a, b) => {
      const x = String(a.stockUpdatedAt || '');
      const y = String(b.stockUpdatedAt || '');
      return x < y ? 1 : x > y ? -1 : 0;
    },
    value: (a, b) => valueOf(b, storeId).cost - valueOf(a, storeId).cost,
  };
  const sorter = sorters[params.sort] || sorters.updated;
  const exact = (row) => Number(Boolean(q) && (skuKey(row.sku) === q || row.barcode.toLowerCase() === q));
  list.sort((a, b) => exact(b) - exact(a) || sorter(a, b) || collator.compare(a.name, b.name));
  return { inStore, list, stats, errors, storeId, threshold };
}

function unique(values) {
  const map = new Map();
  for (const value of values) if (value && !map.has(value.toLowerCase())) map.set(value.toLowerCase(), value);
  return [...map.values()].sort(collator.compare);
}

export async function getInventoryRows(force = false, onProgress) {
  const { rows, errors } = await catalog(force, onProgress);
  return { rows, errors };
}

export function invalidateInventory() {
  invalidate();
}

export async function getInventory(params = {}, onProgress) {
  const { inStore, list, stats, errors, storeId, threshold } = await filtered(params, onProgress);
  onProgress?.('images');
  const pageSize = 30;
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  const page = Math.min(Math.max(1, Number(params.page) || 1), totalPages);
  const slice = list.slice((page - 1) * pageSize, page * pageSize);
  const images = {};
  await Promise.all(STORE_IDS.map(async (id) => {
    const ids = slice.map((row) => row[id]?.id).filter(Boolean).map((value) => new ObjectId(value));
    if (!ids.length) return;
    const db = await getStoreDb(id);
    const docs = await db.collection('products').find({ _id: { $in: ids } }).project({ images: { $slice: 1 }, image: 1, externalImages: { $slice: 1 } }).toArray();
    for (const doc of docs) images[`${id}:${doc._id}`] = image(id, doc);
  }));
  return {
    rows: slice.map((row) => {
      const { search, skus, ...rest } = row;
      const value = valueOf(row, storeId);
      return {
        ...rest,
        image: images[`store1920:${row.store1920?.id}`] || images[`hamody:${row.hamody?.id}`] || '',
        status: statusOf(row, storeId, threshold),
        lowLimit: lowLimit(row, threshold),
        costValue: value.cost,
        retailValue: value.retail,
      };
    }),
    total: list.length,
    page,
    totalPages,
    stats,
    threshold,
    errors,
    brands: unique(inStore.map((row) => row.brand)),
    suppliers: unique(inStore.flatMap((row) => row.suppliers)),
    locations: unique(inStore.map((row) => row.location)),
  };
}

export async function buildInventoryWorkbook(params = {}) {
  const { list, storeId, threshold } = await filtered(params);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Inventory');
  sheet.columns = [
    ['SKU', 18], ['Product', 48], ['Brand', 16], ['Supplier', 20], ['Barcode', 16], ['Location', 14],
    ['Stock', 10], ['Store1920 stock', 15], ['Hamody stock', 14], ['Status', 12], ['Reorder level', 13],
    ['Sold', 10], ['Cost (AED)', 12], ['Price (AED)', 12], ['Stock value at cost (AED)', 22], ['Last stock update', 20], ['Notes', 30],
  ].map(([header, width]) => ({ header, width }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const labels = { in: 'In stock', low: 'Low stock', out: 'Out of stock' };
  for (const row of list) {
    const s = sideFor(row, storeId);
    sheet.addRow([
      row.sku, row.name, row.brand, row.suppliers.join(', '), row.barcode, row.location,
      stockFor(row, storeId), row.store1920?.stock ?? '', row.hamody?.stock ?? '', labels[statusOf(row, storeId, threshold)],
      lowLimit(row, threshold), row.sold, s.cost, s.price, Math.round(valueOf(row, storeId).cost * 100) / 100,
      row.stockUpdatedAt ? new Date(new Date(row.stockUpdatedAt).getTime() + 4 * 3600000) : '', row.notes,
    ]);
  }
  sheet.getColumn(16).numFmt = 'yyyy-mm-dd hh:mm';
  return workbook.xlsx.writeBuffer();
}

function parseQuantity(value) {
  if (text(value) === '') throw new Error('Enter a stock quantity.');
  const amount = Number(value);
  if (!Number.isInteger(amount)) throw new Error('Stock must be a whole number.');
  if (amount < 0) throw new Error('Stock cannot be negative.');
  if (amount > 10000000) throw new Error('That stock quantity is too large.');
  return amount;
}

function nextStock(current, mode, amount) {
  if (mode === 'add') return current + amount;
  if (mode === 'remove') return Math.max(0, current - amount);
  return amount;
}

function cleanDetails(input = {}) {
  const out = {};
  for (const field of TEXT_DETAILS) if (has(input, field)) out[field] = text(input[field]).slice(0, 200);
  for (const field of NUMBER_DETAILS) {
    if (!has(input, field)) continue;
    const value = text(input[field]) === '' ? 0 : Number(input[field]);
    if (!Number.isFinite(value) || value < 0 || value > 10000000) throw new Error('Enter numbers of 0 or more for cost, weight, and size.');
    out[field] = field === 'costPrice' ? Math.round(value * 100) / 100 : value;
  }
  for (const field of BOOL_DETAILS) if (has(input, field)) out[field] = Boolean(input[field]);
  return out;
}

function cleanWarehouse(input = {}) {
  const out = {};
  if (has(input, 'location')) out.location = text(input.location).slice(0, 120);
  if (has(input, 'notes')) out.notes = text(input.notes).slice(0, 2000);
  if (has(input, 'reorderLevel')) out.reorderLevel = text(input.reorderLevel) === '' ? null : parseQuantity(input.reorderLevel);
  return out;
}

function applyStock(product, model, change, set) {
  const writePool = (pool, value) => {
    for (const index of pool.indexes) {
      set[`variants.${index}.stock`] = value;
      set[`variants.${index}.stockQuantity`] = value;
    }
  };
  let total;
  if (change.pools) {
    if (model.shared) throw new Error(`${product.sku || product.name} has no separate options.`);
    total = 0;
    for (const pool of model.pools) {
      const value = has(change.pools, pool.key) ? change.pools[pool.key] : pool.stock;
      writePool(pool, value);
      total += value;
    }
  } else {
    if (!model.shared) throw new Error(`${product.sku || product.name} has several options. Update each option's stock.`);
    total = change.value;
    writePool(model.pools[0], total);
  }
  set.stockQuantity = total;
  set.inStock = total > 0;
  set.stockUpdatedAt = new Date();
  return total;
}

function mapPools(fromModel, toModel, pools) {
  const mapped = {};
  const used = new Set();
  for (const [key, value] of Object.entries(pools)) {
    const source = fromModel.pools.find((pool) => pool.key === key);
    if (!source) continue;
    const free = toModel.pools.filter((pool) => !used.has(pool.key));
    const target = free.find((pool) => source.sku && pool.sku === source.sku && pool.label === source.label)
      || free.find((pool) => pool.label.toLowerCase() === source.label.toLowerCase())
      || free.find((pool) => source.sku && pool.sku === source.sku && fromModel.pools.filter((p) => p.sku === source.sku).length === 1)
      || (fromModel.pools.length === toModel.pools.length ? toModel.pools[fromModel.pools.indexOf(source)] : null);
    if (target && !used.has(target.key)) {
      mapped[target.key] = value;
      used.add(target.key);
    }
  }
  return mapped;
}

async function ownerId(storeId) {
  const db = await getStoreDb(storeId);
  const owner = await db.collection('stores').findOne({}, { projection: { _id: 1 } });
  return String(owner?._id || storeId);
}

function historyEntry(storeId, product, previous, next, action, source, reason, owner) {
  const now = new Date();
  return {
    storeId: String(product.storeId || owner),
    storeName: STORES[storeId].name,
    productId: String(product._id),
    productName: text(product.name),
    sku: text(product.sku),
    actorUserId: '',
    actorEmail: '',
    actorName: ACTOR,
    actorRole: 'unknown',
    action,
    quantityDelta: next - previous,
    previousStock: previous,
    newStock: next,
    source,
    details: reason ? `${reason} (${previous} → ${next})` : `Stock ${previous} → ${next}`,
    metadata: { dashboard: true, reason: reason || '' },
    createdAt: now,
    updatedAt: now,
    __v: 0,
  };
}

const guard = (product) => ({ _id: product._id, stockQuantity: product.stockQuantity === undefined ? { $exists: false } : product.stockQuantity });

async function loadPair(key) {
  const [a, b] = String(key || '').split('|');
  const load = async (storeId, id) => {
    if (!validId(id)) return null;
    const db = await getStoreDb(storeId);
    return db.collection('products').findOne({ _id: new ObjectId(id) }, { projection: PROJECTION });
  };
  const [store1920, hamody] = await Promise.all([load('store1920', a), load('hamody', b)]);
  if (store1920 && hamody && skuKey(store1920.sku) !== skuKey(hamody.sku)) throw new Error('This product pairing changed. Refresh and try again.');
  return { store1920, hamody };
}

function isShared(pair) {
  return Boolean(pair.store1920 && pair.hamody && text(pair.store1920.sku)
    && text(pair.store1920.sku) === text(pair.hamody.sku)
    && pair.store1920.advertisementEnabled !== true && pair.hamody.advertisementEnabled !== true);
}

async function rememberShared(skus) {
  const list = [...new Set(skus.filter(Boolean))];
  if (!list.length) return;
  await recordSharedStock(list.map((sku) => ({ sku })));
}

function invalidate() {
  cache.rows = null;
  cache.at = 0;
  invalidateCostCatalog();
  globalThis.__reports?.clear?.();
  invalidateCompareCache();
}

export async function saveInventoryItem({ key, store, stock, expected = {}, details = {}, warehouse = {}, reason = '' }) {
  const detailSet = cleanDetails(details);
  const meta = cleanWarehouse(warehouse);
  const why = text(reason).slice(0, 200);
  let change = null;
  if (stock) {
    if (stock.pools && typeof stock.pools === 'object') {
      change = { pools: Object.fromEntries(Object.entries(stock.pools).map(([k, v]) => [k, parseQuantity(v)])) };
    } else {
      const mode = ['set', 'add', 'remove'].includes(stock.mode) ? stock.mode : 'set';
      change = { mode, amount: parseQuantity(stock.amount) };
    }
  }
  if (!change && !Object.keys(detailSet).length && !Object.keys(meta).length) throw new Error('Nothing to save.');

  return withStockLock(async () => {
    const pair = await loadPair(key);
    const available = STORE_IDS.filter((id) => pair[id]);
    if (!available.length) throw new Error('Product not found.');
    const shared = isShared(pair);
    const primary = available.includes(store) ? store : available[0];
    const targets = shared ? available : [primary];
    const models = Object.fromEntries(available.map((id) => [id, stockPools(pair[id])]));

    try {
      if (change) {
        for (const id of targets) {
          if (expected[id] !== undefined && Number(expected[id]) !== models[id].stock) {
            throw new Error(`Stock changed on ${STORES[id].name} to ${models[id].stock} since you opened this. Close and refresh to see the latest.`);
          }
        }
        const own = change.pools ? change : { value: nextStock(models[primary].stock, change.mode, change.amount) };
        const plan = [];
        const primarySet = {};
        const primaryTotal = applyStock(pair[primary], models[primary], own, primarySet);
        plan.push({ id: primary, set: primarySet, after: primaryTotal });
        for (const id of targets) {
          if (id === primary) continue;
          let mirror = own;
          if (own.pools) mirror = models[id].shared ? { value: primaryTotal } : { pools: mapPools(models[primary], models[id], own.pools) };
          else if (!models[id].shared) continue;
          const set = {};
          plan.push({ id, set, after: applyStock(pair[id], models[id], mirror, set) });
        }
        for (const { id, set, after } of plan) {
          const product = pair[id];
          const before = models[id].stock;
          const variantsChanged = Object.entries(set).some(([field, value]) => {
            const match = field.match(/^variants\.(\d+)\.stock$/);
            return match && variantStock(product.variants[Number(match[1])]) !== value;
          });
          if (after === before && num(product.stockQuantity) === after && !variantsChanged) continue;
          const db = await getStoreDb(id);
          const result = await db.collection('products').updateOne(guard(product), { $set: { ...set, updatedAt: new Date() } });
          if (!result.matchedCount) throw new Error(`Stock for ${product.sku || product.name} changed on ${STORES[id].name} while saving. Refresh and try again.`);
          const owner = product.storeId ? '' : await ownerId(id);
          await db.collection(HISTORY).insertOne(historyEntry(id, product, before, after, change.mode === 'add' ? 'add_stock' : 'set_stock', 'inventory_page', why, owner))
            .catch((error) => console.warn('Inventory history failed', error?.message));
        }
        if (shared) await rememberShared([text(pair.store1920.sku)]);
      }

      const { costPrice, ...rest } = detailSet;
      if (Object.keys(rest).length) {
        await Promise.all(targets.map(async (id) => {
          await updateProduct(id, String(pair[id]._id), rest);
          if (has(rest, 'barcode') && pair[id].attributes?.barcode) {
            const db = await getStoreDb(id);
            await db.collection('products').updateOne({ _id: pair[id]._id }, { $set: { 'attributes.barcode': rest.barcode } });
          }
        }));
      }
      if (costPrice !== undefined) {
        await saveProductCosts({ targets: targets.map((id) => ({ storeId: id, id: String(pair[id]._id) })), cost: costPrice, source: 'row_edit' });
      }

      if (Object.keys(meta).length) {
        const sku = text((pair.store1920 || pair.hamody).sku);
        const db = await getStoreDb('store1920');
        await db.collection(WAREHOUSE).updateOne({ _id: metaKeyFor(sku, key) }, { $set: { ...meta, sku, updatedAt: new Date() } }, { upsert: true });
      }
    } finally {
      invalidate();
    }
    return { ok: true };
  });
}

export function parseSkuStock(input) {
  const items = [];
  for (const raw of String(input || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^sku\s*([,\t=;]|$)/i.test(line)) continue;
    const match = line.match(/^(.+?)\s*[,\t=;]\s*(\d+)$/);
    if (!match) throw new Error(`Use SKU,quantity on each line. Check "${line}".`);
    items.push({ sku: match[1].trim(), amount: parseQuantity(match[2]) });
  }
  return items;
}

function cellValue(value) {
  if (value && typeof value === 'object') {
    if ('result' in value) return value.result;
    if (value.richText) return value.richText.map((part) => part.text).join('');
    if (value.text) return value.text;
    return '';
  }
  return value ?? '';
}

export async function readStockSheet(file) {
  const name = text(file?.name).toLowerCase();
  if (!file || file.size > 5 * 1024 * 1024) throw new Error('Choose an Excel or CSV file under 5 MB.');
  const buffer = Buffer.from(await file.arrayBuffer());
  let table = [];
  if (name.endsWith('.csv')) {
    const lines = buffer.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const sep = ['\t', ';', ','].find((s) => (lines[0] || '').includes(s)) || ',';
    table = lines.map((line) => {
      const cells = [];
      let cell = '';
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          if (quoted && line[i + 1] === '"') { cell += '"'; i += 1; } else quoted = !quoted;
        } else if (ch === sep && !quoted) {
          cells.push(cell.trim());
          cell = '';
        } else cell += ch;
      }
      cells.push(cell.trim());
      return cells;
    });
  } else if (name.endsWith('.xlsx')) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    workbook.worksheets[0]?.eachRow((row) => table.push(row.values.slice(1).map(cellValue)));
  } else {
    throw new Error('Upload an .xlsx or .csv file.');
  }
  const header = Array.from(table[0] || [], (v) => text(v).toLowerCase().replace(/[^a-z0-9]+/g, ''));
  let skuCol = header.findIndex((h) => ['sku', 'skucode', 'productsku', 'itemsku', 'barcode'].includes(h));
  let stockCol = header.findIndex((h) => ['stock', 'stockquantity', 'stockqty', 'currentstock', 'quantity', 'qty', 'inventory'].includes(h));
  const body = skuCol >= 0 && stockCol >= 0 ? table.slice(1) : table;
  if (skuCol < 0 || stockCol < 0) {
    skuCol = 0;
    stockCol = 1;
  }
  const lines = [];
  for (const row of body) {
    const raw = row[skuCol];
    const sku = typeof raw === 'number' ? String(Math.round(raw)) : text(raw);
    const qty = text(row[stockCol]);
    if (sku && /^\d+(\.0+)?$/.test(qty)) lines.push(`${sku},${Math.round(Number(qty))}`);
  }
  if (!lines.length) throw new Error('No SKU and stock rows found. Use the headers SKU and Stock.');
  return lines;
}

export async function bulkUpdateStock({ keys, lines, mode = 'set', amount, store = 'all', reason = '', source = 'bulk_update' }) {
  if (!['set', 'add', 'remove'].includes(mode)) throw new Error('Unknown stock action.');
  const why = text(reason).slice(0, 200);
  const storeId = STORE_IDS.includes(store) ? store : 'all';
  const items = lines !== undefined ? parseSkuStock(lines) : null;
  const qty = items ? 0 : parseQuantity(amount);
  if (items && !items.length) throw new Error('Paste SKUs like ST4001,20');
  if (!items && !(Array.isArray(keys) && keys.length)) throw new Error('Choose products to update.');
  if ((items || keys).length > 5000) throw new Error('Update at most 5,000 products at a time.');

  return withStockLock(async () => {
    const { rows, errors } = await catalog(true);
    if (errors.length) throw new Error(`${STORES[errors[0].storeId].name} products could not be loaded.`);
    const missing = [];
    const ambiguous = [];
    let jobs;
    if (items) {
      const bySku = new Map();
      const byBarcode = new Map();
      const add = (map, k, row) => {
        if (!k) return;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(row);
      };
      for (const row of rows) {
        if (storeId !== 'all' && !row[storeId]) continue;
        add(bySku, skuKey(row.sku), row);
        add(byBarcode, skuKey(row.barcode), row);
      }
      const seen = new Map();
      for (const item of items) {
        const matches = bySku.get(skuKey(item.sku)) || byBarcode.get(skuKey(item.sku)) || [];
        if (!matches.length) missing.push(item.sku);
        else if (matches.length > 1) ambiguous.push(item.sku);
        else seen.set(matches[0].key, { row: matches[0], amount: item.amount });
      }
      jobs = [...seen.values()];
    } else {
      const wanted = new Set(keys);
      jobs = rows.filter((row) => wanted.has(row.key)).map((row) => ({ row, amount: qty }));
    }
    if (!jobs.length) {
      if (ambiguous.length) throw new Error(`${ambiguous.slice(0, 5).join(', ')} matches more than one product. Update those from the list.`);
      throw new Error(missing.length ? `No products found for ${missing.slice(0, 5).join(', ')}.` : 'Choose products to update.');
    }

    const result = { updated: 0, unchanged: 0, store1920: 0, hamody: 0, missing, ambiguous, skipped: [], conflicts: 0 };
    const sharedSkus = [];
    const batches = { store1920: [], hamody: [] };
    const docs = {};
    const owners = {};
    await Promise.all(STORE_IDS.map(async (id) => {
      const ids = jobs.filter((job) => job.row[id]).map((job) => new ObjectId(job.row[id].id));
      const db = await getStoreDb(id);
      const found = ids.length ? await db.collection('products').find({ _id: { $in: ids } }, { projection: PROJECTION }).batchSize(5000).toArray() : [];
      docs[id] = new Map(found.map((doc) => [String(doc._id), doc]));
      owners[id] = found.some((doc) => !doc.storeId) ? await ownerId(id) : '';
    }));

    for (const job of jobs) {
      const pair = Object.fromEntries(STORE_IDS.map((id) => [id, job.row[id] ? docs[id].get(job.row[id].id) || null : null]));
      const available = STORE_IDS.filter((id) => pair[id]);
      if (!available.length) continue;
      const shared = isShared(pair);
      const primary = available.includes(storeId) ? storeId : available[0];
      const targets = shared ? available : [primary];
      const models = Object.fromEntries(targets.map((id) => [id, stockPools(pair[id])]));
      if (targets.some((id) => !models[id].shared)) {
        result.skipped.push(job.row.sku || job.row.name);
        continue;
      }
      const value = nextStock(models[primary].stock, mode, job.amount);
      let changed = false;
      for (const id of targets) {
        const product = pair[id];
        const before = models[id].stock;
        if (before === value && num(product.stockQuantity) === value) continue;
        const set = {};
        applyStock(product, models[id], { value }, set);
        batches[id].push({
          product,
          op: { updateOne: { filter: guard(product), update: { $set: { ...set, updatedAt: new Date() } } } },
          history: historyEntry(id, product, before, value, source === 'excel' ? 'import' : 'bulk_update', source === 'excel' ? 'bulk_sku_excel' : source === 'sku_list' ? 'bulk_sku' : 'bulk_update', why, owners[id]),
        });
        result[id] += 1;
        changed = true;
      }
      if (changed) result.updated += 1;
      else result.unchanged += 1;
      if (shared && changed) sharedSkus.push(text(pair.store1920.sku));
    }

    try {
      for (const id of STORE_IDS) {
        const batch = batches[id];
        if (!batch.length) continue;
        const db = await getStoreDb(id);
        const written = await db.collection('products').bulkWrite(batch.map((item) => item.op), { ordered: false });
        let history = batch.map((item) => item.history);
        if (written.matchedCount !== batch.length) {
          result.conflicts += batch.length - written.matchedCount;
          const after = await db.collection('products').find({ _id: { $in: batch.map((item) => item.product._id) } }, { projection: { stockUpdatedAt: 1 } }).toArray();
          const stamps = new Map(after.map((doc) => [String(doc._id), new Date(doc.stockUpdatedAt || 0).getTime()]));
          history = batch.filter((item) => stamps.get(String(item.product._id)) === item.op.updateOne.update.$set.stockUpdatedAt.getTime()).map((item) => item.history);
        }
        if (history.length) await db.collection(HISTORY).insertMany(history).catch((error) => console.warn('Inventory history failed', error?.message));
      }
      await rememberShared(sharedSkus);
    } finally {
      invalidate();
    }
    return result;
  });
}

export async function getInventoryHistory({ store = 'all', sku = '', page = 1 } = {}) {
  const size = 20;
  const current = Math.min(500, Math.max(1, Number(page) || 1));
  const filter = text(sku) ? { sku: text(sku) } : {};
  const lists = await Promise.all(resolveStoreIds(store).map(async (storeId) => {
    const db = await getStoreDb(storeId);
    const collection = db.collection(HISTORY);
    const [docs, total] = await Promise.all([
      collection.find(filter).sort({ createdAt: -1 }).limit(current * size).toArray(),
      collection.countDocuments(filter),
    ]);
    return {
      total,
      rows: docs.map((doc) => ({
        id: `${storeId}:${doc._id}`,
        storeId,
        storeName: STORES[storeId].name,
        productName: doc.productName || '',
        sku: doc.sku || '',
        action: doc.action || '',
        previousStock: doc.previousStock ?? null,
        newStock: doc.newStock ?? null,
        delta: doc.quantityDelta ?? null,
        details: doc.details || '',
        source: doc.source || '',
        actor: doc.actorName || doc.actorEmail || '',
        createdAt: iso(doc.createdAt),
      })),
    };
  }));
  const total = lists.reduce((sum, list) => sum + list.total, 0);
  const rows = lists.flatMap((list) => list.rows).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return { rows: rows.slice((current - 1) * size, current * size), total, page: current, totalPages: Math.max(1, Math.ceil(total / size)) };
}
