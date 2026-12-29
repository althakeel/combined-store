import { ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS, resolveStoreIds } from '@/lib/stores';
import { progressBus } from '@/lib/progressBus';

const bus = progressBus('productCost');
const collator = new Intl.Collator();

const HISTORY = 'productcosthistories';
const TTL = 60 * 1000;
const text = (value) => String(value ?? '').trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function parseCost(value) {
  if (value === undefined || value === null || text(value) === '') return null;
  const amount = Number(text(value).replace(/^(aed)\s*/i, '').replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) return null;
  return Math.round(amount * 100) / 100;
}

export function image(storeId, product) {
  const raw = text((Array.isArray(product.images) ? product.images.find(Boolean) : '') || product.image || (Array.isArray(product.externalImages) ? product.externalImages.find(Boolean) : ''));
  if (storeId === 'hamody' && raw.includes('hamody-uploads.s3')) {
    const key = raw.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key}`;
  }
  return raw.startsWith('/') ? `${STORES[storeId].siteUrl}${raw}` : raw;
}

export function suppliers(product) {
  const list = Array.isArray(product.supplierNames) && product.supplierNames.length ? product.supplierNames : [product.supplierName];
  return [...new Set(list.map(text).filter(Boolean))];
}

function listing(storeId, product) {
  const variantSkus = (Array.isArray(product.variants) ? product.variants : []).map((v) => text(v?.sku)).filter(Boolean);
  const sku = text(product.sku);
  return {
    storeId,
    id: String(product._id),
    name: text(product.name),
    sku,
    skus: [...new Set([sku, ...variantSkus].filter(Boolean))],
    brand: text(product.brand),
    suppliers: suppliers(product),
    price: num(product.price || product.minVariantPrice),
    cost: num(product.costPrice),
    published: product.published !== false,
    createdAt: product.createdAt ? new Date(product.createdAt).getTime() : 0,
  };
}

async function loadStore(storeId) {
  const db = await getStoreDb(storeId);
  const docs = await db.collection('products').find({}, { batchSize: 10000 }).project({
    name: 1, sku: 1, brand: 1, supplierName: 1, supplierNames: 1, price: 1, minVariantPrice: 1,
    costPrice: 1, published: 1, createdAt: 1, 'variants.sku': 1,
  }).toArray();
  return docs.map((doc) => listing(storeId, doc));
}

function pairRows(byStore) {
  const rows = [];
  const hamodyBySku = new Map();
  for (const item of byStore.hamody) {
    const key = item.sku.toLowerCase();
    if (!key) continue;
    if (!hamodyBySku.has(key)) hamodyBySku.set(key, []);
    hamodyBySku.get(key).push(item);
  }
  const used = new Set();
  const make = (a, b) => {
    const main = a || b;
    rows.push({
      key: `${a?.id || ''}:${b?.id || ''}`,
      name: main.name,
      sku: main.sku || main.skus[0] || '',
      skus: [...new Set([...(a?.skus || []), ...(b?.skus || [])])],
      brand: a?.brand || b?.brand || '',
      suppliers: [...new Set([...(a?.suppliers || []), ...(b?.suppliers || [])])],
      createdAt: Math.max(a?.createdAt || 0, b?.createdAt || 0),
      store1920: a || null,
      hamody: b || null,
    });
  };
  const sorted = [...byStore.store1920].sort((x, y) => Number(y.published) - Number(x.published));
  for (const item of sorted) {
    const candidates = (hamodyBySku.get(item.sku.toLowerCase()) || []).filter((c) => !used.has(c.id));
    const match = candidates.find((c) => c.name.toLowerCase() === item.name.toLowerCase()) || candidates.find((c) => c.published) || candidates[0];
    if (match) used.add(match.id);
    make(item, match);
  }
  for (const item of byStore.hamody) if (!used.has(item.id)) make(null, item);
  return rows.sort((x, y) => y.createdAt - x.createdAt);
}

async function catalog(force = false, onProgress) {
  const cached = globalThis.__costCatalog;
  if (!force && cached && Date.now() - cached.at < TTL) {
    onProgress?.('load', STORE_IDS.length, STORE_IDS.length);
    return cached;
  }
  onProgress?.('load', 0, STORE_IDS.length);
  return bus.follow(onProgress, () => {
    if (!globalThis.__costCatalogLoad) {
      const job = loadCatalog().finally(() => {
        if (globalThis.__costCatalogLoad === job) globalThis.__costCatalogLoad = null;
      });
      globalThis.__costCatalogLoad = job;
    }
    return globalThis.__costCatalogLoad;
  });
}

export function invalidateCostCatalog() {
  globalThis.__costCatalogGeneration = (globalThis.__costCatalogGeneration || 0) + 1;
  globalThis.__costCatalog = null;
  globalThis.__costCatalogLoad = null;
}

async function loadCatalog() {
  const generation = globalThis.__costCatalogGeneration || 0;
  const errors = [];
  const byStore = {};
  let done = 0;
  await Promise.all(STORE_IDS.map(async (storeId) => {
    try {
      byStore[storeId] = await loadStore(storeId);
    } catch (error) {
      byStore[storeId] = [];
      errors.push({ storeId, error: error?.message || 'Could not load products' });
    }
    bus.send('load', ++done, STORE_IDS.length);
  }));
  bus.send('match');
  const next = { at: Date.now(), rows: pairRows(byStore), byStore, errors };
  if (!errors.length && generation === (globalThis.__costCatalogGeneration || 0)) globalThis.__costCatalog = next;
  return next;
}

const compact = (value) => text(value).toLowerCase().replace(/[\s\-_./#]/g, '');

export async function getProductCosts({ store, q, filter, brand, supplier, page, limit, refresh, all, onProgress }) {
  const data = await catalog(refresh, onProgress);
  onProgress?.('match');
  const storeIds = resolveStoreIds(store);
  const sides = (row) => storeIds.map((id) => row[id]).filter(Boolean);
  const scoped = data.rows.filter((row) => sides(row).length);
  const listings = scoped.flatMap(sides);
  const missing = (row) => sides(row).some((side) => side.cost <= 0);
  const differs = (row) => Boolean(row.store1920 && row.hamody && row.store1920.cost !== row.hamody.cost);

  const query = text(q).toLowerCase();
  const queryCompact = compact(q);
  const filtered = scoped.filter((row) => {
    if (filter === 'missing' && !missing(row)) return false;
    if (filter === 'set' && missing(row)) return false;
    if (filter === 'differs' && !differs(row)) return false;
    if (brand && row.brand.toLowerCase() !== text(brand).toLowerCase()) return false;
    if (supplier === '__none' && row.suppliers.length) return false;
    if (supplier && supplier !== '__none' && !row.suppliers.some((s) => s.toLowerCase() === text(supplier).toLowerCase())) return false;
    if (!query) return true;
    const hay = [row.store1920?.name, row.hamody?.name, row.brand, ...row.suppliers, ...row.skus].join(' ').toLowerCase();
    return hay.includes(query) || (queryCompact.length >= 2 && row.skus.some((sku) => compact(sku).includes(queryCompact)));
  });

  if (all === true) return { rows: filtered, storeIds, errors: data.errors };

  const pageSize = Math.min(100, Math.max(1, Number(limit) || 20));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageNum = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const slice = filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize);

  onProgress?.('images');
  const images = {};
  await Promise.all(STORE_IDS.map(async (storeId) => {
    const ids = slice.map((row) => row[storeId]?.id).filter(Boolean).map((id) => new ObjectId(id));
    if (!ids.length) return;
    const db = await getStoreDb(storeId);
    const docs = await db.collection('products').find({ _id: { $in: ids } }).project({ images: { $slice: 1 }, image: 1, externalImages: { $slice: 1 } }).toArray();
    for (const doc of docs) images[`${storeId}:${doc._id}`] = image(storeId, doc);
  }));

  const unique = (values) => {
    const map = new Map();
    for (const value of values) if (value && !map.has(value.toLowerCase())) map.set(value.toLowerCase(), value);
    return [...map.values()].sort(collator.compare);
  };

  return {
    rows: slice.map((row) => ({
      ...row,
      image: images[`store1920:${row.store1920?.id}`] || images[`hamody:${row.hamody?.id}`] || '',
    })),
    page: pageNum,
    totalPages,
    total: filtered.length,
    stats: {
      products: listings.length,
      withCost: listings.filter((side) => side.cost > 0).length,
      missing: listings.filter((side) => side.cost <= 0).length,
      differs: scoped.filter(differs).length,
    },
    brands: unique(scoped.map((row) => row.brand)),
    suppliers: unique(scoped.flatMap((row) => row.suppliers)),
    errors: data.errors,
  };
}

export function parseSkuCosts(input, shared, known = new Set()) {
  const fallback = parseCost(shared);
  const rows = [];
  const invalid = [];
  for (const raw of text(input).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^sku\s*([,\t=;]|$)/i.test(line)) continue;
    const cut = Math.max(...[',', '\t', '=', ';'].map((sep) => line.lastIndexOf(sep)));
    const tail = cut > 0 && !known.has(line.toLowerCase()) ? parseCost(line.slice(cut + 1)) : null;
    const sku = tail === null ? line : line.slice(0, cut).trim();
    const cost = tail ?? fallback;
    if (!sku || cost === null) invalid.push(sku || line);
    else rows.push({ sku, cost });
  }
  return { rows, invalid };
}

async function writeCosts(storeId, updates, source) {
  if (!updates.size) return 0;
  const db = await getStoreDb(storeId);
  const products = db.collection('products');
  const ids = [...updates.keys()].map((id) => new ObjectId(id));
  const before = await products.find({ _id: { $in: ids } }).project({ name: 1, sku: 1, costPrice: 1, storeId: 1 }).toArray();
  const changed = before.filter((doc) => num(doc.costPrice) !== updates.get(String(doc._id)) || doc.costPrice == null);
  if (!changed.length) return 0;
  const now = new Date();
  await products.bulkWrite(changed.map((doc) => ({
    updateOne: { filter: { _id: doc._id }, update: { $set: { costPrice: updates.get(String(doc._id)), updatedAt: now } } },
  })));
  const owner = changed.some((doc) => !doc.storeId) ? await db.collection('stores').findOne({}, { projection: { _id: 1 } }) : null;
  await db.collection(HISTORY).insertMany(changed.map((doc) => {
    const next = updates.get(String(doc._id));
    return {
      storeId: String(doc.storeId || owner?._id || ''),
      productId: String(doc._id),
      productName: doc.name || '',
      sku: doc.sku || '',
      actorUserId: '',
      actorEmail: '',
      actorName: 'HAM Store Hub',
      actorRole: 'unknown',
      action: source === 'row_edit' ? 'set_cost' : 'bulk_set_cost',
      previousCost: num(doc.costPrice),
      newCost: next,
      source,
      details: `Cost ${num(doc.costPrice)} → ${next}`,
      createdAt: now,
      updatedAt: now,
      __v: 0,
    };
  })).catch((error) => console.warn('Cost history failed', error?.message));
  return changed.length;
}

export async function saveProductCosts({ targets, cost, skus, store, source }) {
  const updates = { store1920: new Map(), hamody: new Map() };
  const missing = [];
  let kind = source === 'row_edit' ? 'row_edit' : 'selection';

  if (Array.isArray(targets) && targets.length) {
    const value = parseCost(cost);
    if (value === null) throw new Error('Enter a cost of 0 or more.');
    for (const target of targets.slice(0, 2000)) {
      if (!updates[target?.storeId] || !/^[a-f\d]{24}$/i.test(text(target.id))) continue;
      updates[target.storeId].set(text(target.id), value);
    }
  } else {
    kind = source === 'excel' ? 'excel' : 'sku_list';
    if (!text(skus)) throw new Error('Paste SKUs like ST4001,12.50');
    const data = await catalog(true);
    const failed = data.errors.find((error) => resolveStoreIds(store).includes(error.storeId));
    if (failed) throw new Error(`${STORES[failed.storeId].name} products could not be loaded.`);
    const known = new Set(STORE_IDS.flatMap((id) => data.byStore[id].flatMap((item) => item.skus.map((sku) => sku.toLowerCase()))));
    const { rows, invalid } = parseSkuCosts(skus, cost, known);
    if (invalid.length) throw new Error(`Check ${invalid.slice(0, 5).join(', ')}${invalid.length > 5 ? '…' : ''}. Use one SKU per line with a cost.`);
    if (!rows.length) throw new Error('Paste SKUs like ST4001,12.50');
    if (rows.length > 5000) throw new Error('Update at most 5000 SKUs at a time.');
    const found = new Set();
    for (const storeId of resolveStoreIds(store)) {
      const main = new Map();
      const variant = new Map();
      const add = (index, sku, item) => {
        const key = sku.toLowerCase();
        if (!index.has(key)) index.set(key, new Set());
        index.get(key).add(item);
      };
      for (const item of data.byStore[storeId]) {
        if (item.sku) add(main, item.sku, item);
        for (const sku of item.skus) if (sku !== item.sku) add(variant, sku, item);
      }
      for (const row of rows) {
        const key = row.sku.toLowerCase();
        const matches = [...(main.get(key) || variant.get(key) || [])];
        if (matches.length) found.add(row.sku.toLowerCase());
        for (const item of matches) updates[storeId].set(item.id, row.cost);
      }
    }
    for (const row of rows) if (!found.has(row.sku.toLowerCase())) missing.push(row.sku);
  }

  const matched = updates.store1920.size + updates.hamody.size;
  if (!matched) throw new Error(missing.length ? `No products found for ${missing.slice(0, 5).join(', ')}.` : 'Choose products to update.');
  const [store1920, hamody] = await Promise.all(STORE_IDS.map((id) => writeCosts(id, updates[id], kind)));
  invalidateCostCatalog();
  globalThis.__reports?.clear();
  return { updated: store1920 + hamody, store1920, hamody, unchanged: matched - store1920 - hamody, missing: [...new Set(missing)] };
}

export async function getCostHistory({ store, page }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const size = 20;
  const results = await Promise.all(resolveStoreIds(store).map(async (storeId) => {
    const col = (await getStoreDb(storeId)).collection(HISTORY);
    const [rows, total] = await Promise.all([
      col.find({}).sort({ createdAt: -1 }).limit(pageNum * size).toArray(),
      col.countDocuments({}),
    ]);
    return {
      total,
      rows: rows.map((row) => ({
        id: `${storeId}-${row._id}`,
        storeId,
        storeName: STORES[storeId].name,
        productName: row.productName || '',
        sku: row.sku || '',
        previousCost: num(row.previousCost),
        newCost: num(row.newCost),
        actor: row.actorName || row.actorEmail || '',
        source: row.source || '',
        createdAt: row.createdAt || null,
      })),
    };
  }));
  const total = results.reduce((sum, r) => sum + r.total, 0);
  const rows = results.flatMap((r) => r.rows).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return { rows: rows.slice((pageNum - 1) * size, pageNum * size), page: pageNum, totalPages: Math.max(1, Math.ceil(total / size)) };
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

function sheetSku(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.round(value));
  const sku = text(value);
  return /^\d+\.0+$/.test(sku) ? sku.replace(/\.0+$/, '') : sku;
}

export async function readCostSheet(file) {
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
  const key = (v) => text(v).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const header = (table[0] || []).map(key);
  let skuCol = header.findIndex((h) => ['sku', 'skucode', 'skus', 'productsku', 'itemsku', 'barcode'].includes(h));
  let costCol = header.findIndex((h) => ['cost', 'productcost', 'costprice', 'purchasecost'].includes(h));
  if (costCol < 0) costCol = header.findIndex((h) => ['price', 'amount'].includes(h));
  const body = skuCol >= 0 && costCol >= 0 ? table.slice(1) : table;
  if (skuCol < 0 || costCol < 0) {
    skuCol = 0;
    costCol = 1;
  }
  const lines = [];
  for (const row of body) {
    const sku = sheetSku(row[skuCol]);
    const cost = parseCost(row[costCol]);
    if (sku && cost !== null) lines.push(`${sku},${cost}`);
  }
  if (!lines.length) throw new Error('No SKU and cost rows found. Use the headers SKU and Product cost.');
  return lines;
}
