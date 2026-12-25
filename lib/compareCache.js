import fs from 'node:fs';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';

const CACHE_FILE = path.resolve('.cache/compare-catalog.json');
const MEMORY_TTL_MS = 2 * 60 * 1000;
const DISK_TTL_MS = 20 * 60 * 1000;

const SLIM_PROJECTION = {
  name: 1,
  sku: 1,
  price: 1,
  minVariantPrice: 1,
  AED: 1,
  stockQuantity: 1,
  inStock: 1,
  published: 1,
  brand: 1,
};

function money(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function compareSide(product) {
  if (!product) return null;
  return {
    id: String(product._id),
    name: product.name || '',
    sku: product.sku || '',
    brand: product.brand || '',
    price: money(product.price || product.minVariantPrice),
    compareAt: money(product.AED),
    stockQuantity: Number(product.stockQuantity || 0),
    inStock: product.inStock !== false,
    published: product.published !== false,
    image: '',
  };
}

function buildRows(store1920Rows, hamodyRows) {
  const bySku = new Map();
  const add = (storeId, product) => {
    const sku = String(product.sku || '').trim();
    if (!sku) return;
    if (!bySku.has(sku)) bySku.set(sku, { sku, store1920: null, hamody: null });
    bySku.get(sku)[storeId] = compareSide(product);
  };
  store1920Rows.forEach((product) => add('store1920', product));
  hamodyRows.forEach((product) => add('hamody', product));

  return [...bySku.values()].map((row) => {
    const both = Boolean(row.store1920 && row.hamody);
    const priceDiff = both ? Number((row.store1920.price - row.hamody.price).toFixed(2)) : null;
    const stockDiff = both ? row.store1920.stockQuantity - row.hamody.stockQuantity : null;
    return {
      ...row,
      name: row.store1920?.name || row.hamody?.name || row.sku,
      both,
      onlyStore1920: Boolean(row.store1920 && !row.hamody),
      onlyHamody: Boolean(!row.store1920 && row.hamody),
      priceMismatch: both && priceDiff !== 0,
      stockMismatch: both && stockDiff !== 0,
      priceDiff,
      stockDiff,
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
    if (!parsed?.at || !Array.isArray(parsed.rows)) return null;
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
  return db.collection('products').find({}).project(SLIM_PROJECTION).toArray();
}

async function loadFreshCatalog() {
  const [store1920Result, hamodyResult] = await Promise.allSettled([
    loadStoreProducts('store1920'),
    loadStoreProducts('hamody'),
  ]);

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
    at: Date.now(),
    rows,
    stats: statsFrom(rows),
    errors,
  };
  globalThis.__hamstoreCompareCatalog = payload;
  writeDiskCache(payload);
  return payload;
}

function refreshInBackground() {
  if (globalThis.__hamstoreCompareRefresh) return;
  globalThis.__hamstoreCompareRefresh = loadFreshCatalog()
    .catch(() => null)
    .finally(() => {
      globalThis.__hamstoreCompareRefresh = null;
    });
}

export function invalidateCompareCache() {
  globalThis.__hamstoreCompareCatalog = null;
  try {
    if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
  } catch {
    // Ignore cache delete failures.
  }
}

export async function getCompareCatalog({ force = false } = {}) {
  if (!force) {
    const memory = globalThis.__hamstoreCompareCatalog;
    if (memory && Date.now() - memory.at < MEMORY_TTL_MS) return memory;

    const disk = readDiskCache();
    if (disk && Date.now() - disk.at < DISK_TTL_MS) {
      globalThis.__hamstoreCompareCatalog = disk;
      refreshInBackground();
      return disk;
    }
  }

  if (globalThis.__hamstoreCompareLoad) return globalThis.__hamstoreCompareLoad;
  globalThis.__hamstoreCompareLoad = loadFreshCatalog().finally(() => {
    globalThis.__hamstoreCompareLoad = null;
  });
  return globalThis.__hamstoreCompareLoad;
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

export async function attachCompareImages(rows) {
  const ids = { store1920: [], hamody: [] };
  for (const row of rows) {
    if (row.store1920?.id && ObjectId.isValid(row.store1920.id)) ids.store1920.push(new ObjectId(row.store1920.id));
    if (row.hamody?.id && ObjectId.isValid(row.hamody.id)) ids.hamody.push(new ObjectId(row.hamody.id));
  }

  const images = { store1920: {}, hamody: {} };
  await Promise.all(['store1920', 'hamody'].map(async (storeId) => {
    if (!ids[storeId].length) return;
    try {
      const db = await getStoreDb(storeId);
      const products = await db.collection('products')
        .find({ _id: { $in: ids[storeId] } })
        .project({ images: 1, image: 1, externalImages: 1 })
        .toArray();
      for (const product of products) {
        images[storeId][String(product._id)] = productImage(storeId, product);
      }
    } catch {
      // Keep compare rows even if images fail.
    }
  }));

  return rows.map((row) => ({
    ...row,
    store1920: row.store1920 ? { ...row.store1920, image: images.store1920[row.store1920.id] || '' } : null,
    hamody: row.hamody ? { ...row.hamody, image: images.hamody[row.hamody.id] || '' } : null,
  }));
}
