import fs from 'node:fs';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { stampOf } from '@/lib/detailCompare';
import { VARIANT_PROJECTION, matchedVariants, variantSkus } from '@/lib/variantSearch';

const CACHE_VERSION = 3;

const CACHE_FILE = path.resolve('.cache/compare-catalog.json');
const MEMORY_TTL_MS = 2 * 60 * 1000;
const DISK_TTL_MS = 20 * 60 * 1000;

const SLIM_PROJECTION = {
  name: 1,
  sku: 1,
  slug: 1,
  price: 1,
  minVariantPrice: 1,
  AED: 1,
  stockQuantity: 1,
  inStock: 1,
  published: 1,
  brand: 1,
  updatedAt: 1,
  'variants.sku': 1,
};

function money(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function compareSide(product) {
  if (!product) return null;
  const variants = variantSkus(product);
  return {
    ...(variants.length ? { variantSkus: variants } : {}),
    id: String(product._id),
    name: product.name || '',
    sku: product.sku || '',
    slug: product.slug || '',
    brand: product.brand || '',
    price: money(product.price || product.minVariantPrice),
    compareAt: money(product.AED),
    stockQuantity: Number(product.stockQuantity || 0),
    inStock: product.inStock !== false,
    published: product.published !== false,
    updatedAt: stampOf(product.updatedAt),
    image: '',
  };
}

function pickListing(candidates, other) {
  if (!candidates?.length) return null;
  if (candidates.length === 1) return candidates[0];
  const slug = String(other?.slug || '').trim();
  const name = String(other?.name || '').trim().toLowerCase();
  return candidates.find((item) => slug && String(item.slug || '').trim() === slug)
    || candidates.find((item) => name && String(item.name || '').trim().toLowerCase() === name)
    || candidates.find((item) => item.published !== false)
    || candidates[0];
}

function groupBySku(rows) {
  const map = new Map();
  for (const product of rows) {
    const sku = String(product.sku || '').trim();
    if (!sku) continue;
    if (!map.has(sku)) map.set(sku, []);
    map.get(sku).push(compareSide(product));
  }
  return map;
}

function variantOnlyListings(rows) {
  return rows
    .filter((product) => !String(product.sku || '').trim() && Array.isArray(product.variants))
    .map(compareSide)
    .filter((side) => side.variantSkus?.length);
}

function attachVariantOnly(pairs, store1920Rows, hamodyRows) {
  const pending = { store1920: variantOnlyListings(store1920Rows), hamody: variantOnlyListings(hamodyRows) };
  if (!pending.store1920.length && !pending.hamody.length) return;
  const index = new Map();
  for (const [sku, pair] of pairs) {
    for (const side of [pair.store1920, pair.hamody]) {
      if (!side) continue;
      for (const code of [side.sku, ...(side.variantSkus || [])]) {
        if (code && !index.has(String(code).trim())) index.set(String(code).trim(), sku);
      }
    }
  }
  for (const storeId of ['store1920', 'hamody']) {
    const otherId = storeId === 'store1920' ? 'hamody' : 'store1920';
    for (const side of pending[storeId]) {
      const key = side.variantSkus.map((code) => index.get(code)).find((sku) => sku && pairs.get(sku)?.[otherId] && !pairs.get(sku)?.[storeId]);
      if (key) {
        const pair = pairs.get(key);
        pair[storeId] = side;
        pair.variantOnly = true;
        continue;
      }
      if (side.variantSkus.some((code) => index.has(code))) continue;
      const sku = side.variantSkus[0];
      pairs.set(sku, { store1920: null, hamody: null, [storeId]: side, variantOnly: true });
      for (const code of side.variantSkus) index.set(code, sku);
    }
  }
}

function buildRows(store1920Rows, hamodyRows) {
  const storeMap = groupBySku(store1920Rows);
  const hamodyMap = groupBySku(hamodyRows);
  const skus = new Set([...storeMap.keys(), ...hamodyMap.keys()]);
  const pairs = new Map();
  for (const sku of skus) {
    const hamody = pickListing(hamodyMap.get(sku), null);
    pairs.set(sku, { store1920: pickListing(storeMap.get(sku), hamody), hamody });
  }
  attachVariantOnly(pairs, store1920Rows, hamodyRows);

  return [...pairs].map(([sku, { store1920, hamody, variantOnly }]) => {
    const both = Boolean(store1920 && hamody);
    const priceDiff = both ? Number((store1920.price - hamody.price).toFixed(2)) : null;
    const stockDiff = both ? store1920.stockQuantity - hamody.stockQuantity : null;
    return {
      sku,
      store1920,
      hamody,
      name: store1920?.name || hamody?.name || sku,
      both,
      onlyStore1920: Boolean(store1920 && !hamody),
      onlyHamody: Boolean(!store1920 && hamody),
      priceMismatch: both && priceDiff !== 0,
      stockMismatch: both && stockDiff !== 0,
      priceDiff,
      stockDiff,
      ...(variantOnly ? { variantOnly: true } : {}),
    };
  });
}

function statsFrom(rows) {
  return {
    compared: rows.length,
    both: rows.filter((row) => row.both).length,
    onlyStore1920: rows.filter((row) => row.onlyStore1920).length,
    onlyHamody: rows.filter((row) => row.onlyHamody).length,
    missing: rows.filter((row) => row.onlyStore1920 || row.onlyHamody).length,
    priceMismatch: rows.filter((row) => row.priceMismatch).length,
    stockMismatch: rows.filter((row) => row.stockMismatch).length,
  };
}

function readDiskCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (!parsed?.at || parsed.version !== CACHE_VERSION || !Array.isArray(parsed.rows)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDiskCache(payload) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(payload));
  } catch {
    // Cache is only a speed helper.
  }
}

async function loadStoreProducts(storeId) {
  const db = await getStoreDb(storeId);
  return db.collection('products').find({}, { batchSize: 10000 }).project(SLIM_PROJECTION).toArray();
}

const listeners = globalThis.__hamstoreCompareListeners || (globalThis.__hamstoreCompareListeners = new Set());

function report(...args) {
  for (const listener of listeners) listener(...args);
}

async function loadFreshCatalog() {
  const generation = globalThis.__hamstoreCompareGeneration || 0;
  let done = 0;
  report('load', 0, 2);
  const [store1920Result, hamodyResult] = await Promise.allSettled(['store1920', 'hamody'].map((storeId) => (
    loadStoreProducts(storeId).finally(() => report('load', ++done, 2))
  )));
  report('match');

  const errors = [];
  const store1920Rows = store1920Result.status === 'fulfilled' ? store1920Result.value : [];
  const hamodyRows = hamodyResult.status === 'fulfilled' ? hamodyResult.value : [];
  if (store1920Result.status === 'rejected') {
    errors.push({ storeId: 'store1920', error: store1920Result.reason?.message || 'Store1920 products failed' });
  }
  if (hamodyResult.status === 'rejected') {
    errors.push({ storeId: 'hamody', error: hamodyResult.reason?.message || 'Hamody products failed' });
  }

  const rows = buildRows(store1920Rows, hamodyRows);
  const payload = {
    version: CACHE_VERSION,
    at: Date.now(),
    rows,
    stats: statsFrom(rows),
    errors,
  };
  if (generation === (globalThis.__hamstoreCompareGeneration || 0)) {
    globalThis.__hamstoreCompareCatalog = payload;
    writeDiskCache(payload);
  }
  return payload;
}

function loadOnce() {
  if (!globalThis.__hamstoreCompareLoad) {
    const job = loadFreshCatalog().finally(() => {
      if (globalThis.__hamstoreCompareLoad === job) globalThis.__hamstoreCompareLoad = null;
    });
    globalThis.__hamstoreCompareLoad = job;
  }
  return globalThis.__hamstoreCompareLoad;
}

export function invalidateCompareCache() {
  globalThis.__hamstoreCompareGeneration = (globalThis.__hamstoreCompareGeneration || 0) + 1;
  globalThis.__hamstoreCompareLoad = null;
  globalThis.__hamstoreCompareCatalog = null;
  try {
    if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
  } catch {
    // Ignore cache delete failures.
  }
}

export async function getCompareCatalog({ force = false, onProgress } = {}) {
  if (!force) {
    const cached = globalThis.__hamstoreCompareCatalog || readDiskCache();
    if (cached?.version === CACHE_VERSION && Date.now() - cached.at < DISK_TTL_MS) {
      globalThis.__hamstoreCompareCatalog = cached;
      if (Date.now() - cached.at >= MEMORY_TTL_MS) loadOnce().catch(() => null);
      onProgress?.('load', 2, 2);
      return cached;
    }
  }

  if (onProgress) listeners.add(onProgress);
  try {
    onProgress?.('load', 0, 2);
    return await loadOnce();
  } finally {
    if (onProgress) listeners.delete(onProgress);
  }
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

function productImage(storeId, product) {
  const images = Array.isArray(product?.images) ? product.images : [];
  const raw = images.find(Boolean) || product?.image || (Array.isArray(product?.externalImages) ? product.externalImages.find(Boolean) : '') || '';
  return readableImage(storeId, raw);
}

export async function attachCompareImages(rows, q = '') {
  const ids = { store1920: [], hamody: [] };
  for (const row of rows) {
    if (row.store1920?.id && ObjectId.isValid(row.store1920.id)) ids.store1920.push(new ObjectId(row.store1920.id));
    if (row.hamody?.id && ObjectId.isValid(row.hamody.id)) ids.hamody.push(new ObjectId(row.hamody.id));
  }

  const images = { store1920: {}, hamody: {} };
  const variants = { store1920: {}, hamody: {} };
  const projection = { images: 1, image: 1, externalImages: 1, ...(q ? { sku: 1, ...VARIANT_PROJECTION } : {}) };
  await Promise.all(['store1920', 'hamody'].map(async (storeId) => {
    if (!ids[storeId].length) return;
    try {
      const db = await getStoreDb(storeId);
      const products = await db.collection('products')
        .find({ _id: { $in: ids[storeId] } })
        .project(projection)
        .toArray();
      for (const product of products) {
        images[storeId][String(product._id)] = productImage(storeId, product);
        if (q) variants[storeId][String(product._id)] = matchedVariants(product, q);
      }
    } catch {
      // Keep compare rows even if images fail.
    }
  }));

  const side = (storeId, value) => {
    if (!value) return null;
    const { updatedAt, variantSkus: codes, ...rest } = value;
    return { ...rest, image: images[storeId][value.id] || '' };
  };
  return rows.map((row) => {
    const next = { ...row, store1920: side('store1920', row.store1920), hamody: side('hamody', row.hamody) };
    if (q) {
      const found = new Map();
      for (const storeId of ['store1920', 'hamody']) {
        for (const variant of variants[storeId][row[storeId]?.id] || []) {
          const entry = found.get(variant.sku) || { sku: variant.sku, label: variant.label };
          if (!entry.label) entry.label = variant.label;
          entry[storeId] = { price: variant.price, stock: variant.stock };
          found.set(variant.sku, entry);
        }
      }
      if (found.size) next.variants = [...found.values()];
    }
    return next;
  });
}
