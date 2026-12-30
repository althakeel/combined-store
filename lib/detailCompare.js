import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { DETAIL_GROUPS, detailLabel } from '@/lib/detailGroups';

const INDEX_VERSION = 2;
const FULL_SCAN_MS = 30 * 60 * 1000;
const CATEGORY_TTL_MS = 60 * 1000;
const STORE_IDS = ['store1920', 'hamody'];
const DETAIL_CACHE_FILE = path.resolve('.cache/detail-index.json');

function attr(product, key) {
  return product?.attributes?.[key];
}

function str(value) {
  return value == null ? '' : String(value);
}

function clean(value) {
  return str(value)
    .replace(/https?:\/\/hamody-uploads\.s3[^/"'\s<>]*\.amazonaws\.com\/([^"'\s<>?]+)(\?[^"'\s<>]*)?/g, 'https://www.hamody.com/api/media/$1')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function list(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.split(',');
  return [];
}

function words(value) {
  return list(value).map((item) => str(item).trim()).filter(Boolean);
}

function imageUrl(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry.trim();
  if (typeof entry === 'object') {
    return str(entry.url || entry.src || entry.path || entry.secure_url || entry.image || entry.imageUrl).trim();
  }
  return '';
}

function images(value) {
  const items = Array.isArray(value) ? value : (value ? [value] : []);
  return [...new Set(items.map(imageUrl).filter(Boolean))];
}

function specs(value) {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    if (Array.isArray(row)) return [str(row[0]).trim(), str(row[1]).trim()];
    if (row && typeof row === 'object') return [str(row.property || row.name || row[0]).trim(), str(row.value || row[1]).trim()];
    return [str(row).trim(), ''];
  }).filter(([key, val]) => key || val);
}

function badges(value) {
  return (Array.isArray(value) ? value : []).filter((badge) => str(typeof badge === 'string' ? badge : (badge?.label || badge?.name)).trim());
}

function badgeLabel(badge) {
  return str(typeof badge === 'string' ? badge : (badge?.label || badge?.name)).trim();
}

function categoryIds(product) {
  return [...new Set([...(Array.isArray(product.categories) ? product.categories : []), product.category]
    .map((id) => str(id?._id || id).trim()).filter(Boolean))];
}

function categoryKey(category) {
  return str(category?.name || category?.slug).trim().toLowerCase().replace(/\s+/g, ' ');
}

function visible(value) {
  const html = clean(value);
  if (!html) return '';
  const media = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((match) => match[1]);
  const body = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return media.length ? `${body}\n${media.join('\n')}` : body;
}

const text = (key, label) => ({
  key, label, kind: 'text',
  read: (p) => str(p[key] || attr(p, key) || ''),
  norm: visible,
});

const number = (key, label) => ({
  key, label, kind: 'number',
  read: (p) => Number(p[key] || attr(p, key) || 0) || 0,
  norm: (v) => (v ? String(v) : ''),
});

const wordList = (key, label) => ({
  key, label, kind: 'words',
  read: (p) => words(p[key]),
  norm: (v) => [...new Set(v.map((item) => item.toLowerCase()))].sort().join('\n'),
});

const GROUPS = {
  name: [text('name', 'Name'), text('nameAr', 'Name (Arabic)')],
  description: [text('description', 'Description'), text('descriptionAr', 'Description (Arabic)')],
  short: [
    text('shortDescription', 'Short description'),
    text('shortDescriptionAr', 'Short description (Arabic)'),
    text('shortDescription2', 'Second short description'),
    text('shortDescription2Ar', 'Second short description (Arabic)'),
    text('additionalDetails', 'Additional details'),
  ],
  specs: [
    {
      key: 'specTableRows', label: 'Specifications', kind: 'specs',
      read: (p) => specs(p.specTableRows?.length ? p.specTableRows : attr(p, 'specRows')),
      norm: (v) => v.map((row) => row.join(': ')).join('\n'),
    },
    {
      key: 'specTableRowsAr', label: 'Specifications (Arabic)', kind: 'specs',
      read: (p) => specs(attr(p, 'specRowsAr')),
      norm: (v) => v.map((row) => row.join(': ')).join('\n'),
    },
  ],
  images: [{
    key: 'images', label: 'Images', kind: 'images',
    read: (p) => [...new Set([...images(p.images), ...images(p.externalImages)])],
    norm: (v) => v.map(clean).sort().join('\n'),
  }],
  categories: [],
  brand: [
    { ...text('brand', 'Brand'), norm: (v) => visible(v).toLowerCase() },
    text('brandAr', 'Brand (Arabic)'),
  ],
  tags: [
    wordList('tags', 'Tags'),
    {
      key: 'badges', label: 'Badges', kind: 'badges',
      read: (p) => badges(attr(p, 'badges')),
      norm: (v) => v.map(badgeLabel).join('\n'),
    },
  ],
  seo: [
    text('seoTitle', 'SEO title'),
    text('seoDescription', 'SEO description'),
    text('seoH1', 'SEO heading'),
    text('seoH1Ar', 'SEO heading (Arabic)'),
    wordList('seoKeywords', 'SEO keywords'),
  ],
  aplus: [
    text('aPlusDesktop', 'A+ desktop'),
    text('aPlusMobile', 'A+ mobile'),
    text('aPlusDesktopAr', 'A+ desktop (Arabic)'),
    text('aPlusMobileAr', 'A+ mobile (Arabic)'),
    ...['aPlusDesktopImages', 'aPlusMobileImages'].map((key) => ({
      key, label: key === 'aPlusDesktopImages' ? 'A+ desktop images' : 'A+ mobile images', kind: 'aplusImages',
      read: (p) => images(p[key]),
      norm: (v) => v.map(clean).join('\n'),
    })),
  ],
  shipping: [
    number('shippingWeightKg', 'Weight (kg)'),
    number('lengthCm', 'Length (cm)'),
    number('widthCm', 'Width (cm)'),
    number('heightCm', 'Height (cm)'),
    text('barcode', 'Barcode'),
    text('hsCode', 'HS code'),
    text('originCountry', 'Origin country'),
  ],
};

const ATTR_ONLY = new Set(['shortDescription2Ar', 'additionalDetails']);
const ATTR_MIRROR = new Set(['brand', 'brandAr', 'shortDescription', 'shortDescriptionAr', 'shortDescription2']);

const projection = { sku: 1, updatedAt: 1, category: 1, categories: 1, externalImages: 1, 'attributes.specRows': 1, 'attributes.specRowsAr': 1 };
for (const field of Object.values(GROUPS).flat()) {
  if (field.key === 'specTableRowsAr' || field.key === 'specTableRows') {
    projection.specTableRows = 1;
    continue;
  }
  if (field.kind === 'badges' || ATTR_ONLY.has(field.key)) {
    projection[`attributes.${field.key}`] = 1;
    continue;
  }
  projection[field.key] = 1;
  if (field.kind === 'text' || field.kind === 'number') projection[`attributes.${field.key}`] = 1;
}
export const DETAIL_PROJECTION = projection;

const writeProjection = { specTableColumns: 1, 'variants.sku': 1 };
for (const key of Object.keys(projection)) {
  if (!key.startsWith('attributes.')) writeProjection[key] = 1;
}
writeProjection.attributes = 1;
export const DETAIL_WRITE_PROJECTION = writeProjection;

function digest(value) {
  return value ? crypto.createHash('sha1').update(value).digest('base64').slice(0, 12) : '';
}

function fingerprint(product) {
  const prints = {};
  for (const [group, fields] of Object.entries(GROUPS)) {
    if (group === 'categories') continue;
    const parts = fields.map((field) => field.norm(field.read(product)));
    prints[group] = parts.some(Boolean) ? digest(parts.join('\u0001')) : '';
  }
  return { stamp: stampOf(product.updatedAt), prints, categories: categoryIds(product) };
}

export function stampOf(value) {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

export async function loadCategories(storeId) {
  const db = await getStoreDb(storeId);
  const rows = await db.collection('categories').find({}).project({ name: 1, slug: 1, parentId: 1 }).toArray();
  return new Map(rows.map((row) => [String(row._id), row]));
}

async function cachedCategories() {
  const index = indexState();
  if (index.categories && Date.now() - index.categoriesAt < CATEGORY_TTL_MS) return index.categories;
  const maps = await Promise.all(STORE_IDS.map(loadCategories));
  index.categories = maps;
  index.categoriesAt = Date.now();
  return maps;
}

function readDetailCache() {
  try {
    if (!fs.existsSync(DETAIL_CACHE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(DETAIL_CACHE_FILE, 'utf8'));
    if (parsed?.version !== INDEX_VERSION || !parsed.stores) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDetailCache(index) {
  try {
    const stores = {};
    for (const storeId of STORE_IDS) stores[storeId] = Object.fromEntries(index.stores[storeId]);
    fs.mkdirSync(path.dirname(DETAIL_CACHE_FILE), { recursive: true });
    fs.writeFileSync(DETAIL_CACHE_FILE, JSON.stringify({
      version: INDEX_VERSION,
      at: Date.now(),
      fullAt: index.fullAt,
      stores,
    }));
  } catch {
    // Cache is only a speed helper.
  }
}

function categoryPrint(ids, categories) {
  return [...new Set(ids.map((id) => categoryKey(categories.get(id))).filter(Boolean))].sort().join('\u0001');
}

function diffPrints(a, b, catsA, catsB) {
  const out = [];
  for (const { key } of DETAIL_GROUPS) {
    if (key === 'categories') {
      if (categoryPrint(a.categories, catsA) !== categoryPrint(b.categories, catsB)) out.push(key);
    } else if (a.prints[key] !== b.prints[key]) {
      out.push(key);
    }
  }
  return out;
}

export function diffDetails(store1920, hamody, categories) {
  return diffPrints(fingerprint(store1920), fingerprint(hamody), categories.store1920, categories.hamody);
}

export function descriptionsDiffer(store1920, hamody) {
  const print = (product) => {
    const parts = GROUPS.description.map((field) => field.norm(field.read(product)));
    return parts.some(Boolean) ? digest(parts.join('\u0001')) : '';
  };
  return print(store1920) !== print(hamody);
}

function indexState() {
  if (globalThis.__hamstoreDetailIndex?.version !== INDEX_VERSION) {
    const cached = readDetailCache();
    const stores = { store1920: new Map(), hamody: new Map() };
    if (cached) {
      for (const storeId of STORE_IDS) {
        for (const [id, value] of Object.entries(cached.stores[storeId] || {})) stores[storeId].set(id, value);
      }
    }
    globalThis.__hamstoreDetailIndex = {
      version: INDEX_VERSION,
      stores,
      fullAt: cached?.fullAt || 0,
      job: null,
      result: null,
      categories: null,
      categoriesAt: 0,
    };
  }
  return globalThis.__hamstoreDetailIndex;
}

async function refreshStore(index, storeId, sides, full) {
  const db = await getStoreDb(storeId);
  const known = index.stores[storeId];
  const stale = sides.filter((side) => {
    const hit = known.get(side.id);
    return full || !hit || hit.stamp !== (side.updatedAt || 0);
  });
  const products = db.collection('products');
  const remember = (doc) => known.set(String(doc._id), fingerprint(doc));
  if (stale.length > sides.length / 3) {
    const wanted = new Set(stale.map((side) => side.id));
    const cursor = products.find({}, { batchSize: 1000 }).project(DETAIL_PROJECTION);
    for await (const doc of cursor) {
      if (wanted.has(String(doc._id))) remember(doc);
    }
  } else {
    const batches = [];
    for (let i = 0; i < stale.length; i += 800) {
      const ids = stale.slice(i, i + 800).filter((side) => ObjectId.isValid(side.id)).map((side) => new ObjectId(side.id));
      if (ids.length) batches.push(ids);
    }
    for (let i = 0; i < batches.length; i += 4) {
      const docs = await Promise.all(batches.slice(i, i + 4).map((ids) => (
        products.find({ _id: { $in: ids } }).project(DETAIL_PROJECTION).toArray()
      )));
      docs.flat().forEach(remember);
    }
  }
  const live = new Map();
  for (const side of sides) if (known.has(side.id)) live.set(side.id, known.get(side.id));
  index.stores[storeId] = live;
}

async function buildIndex(catalog) {
  const index = indexState();
  const pairs = catalog.rows.filter((row) => row.both);
  const full = Date.now() - index.fullAt > FULL_SCAN_MS;
  const [, categoryMaps] = await Promise.all([
    Promise.all(STORE_IDS.map((storeId) => refreshStore(index, storeId, pairs.map((row) => row[storeId]), full))),
    cachedCategories(),
  ]);
  if (full) index.fullAt = Date.now();
  const bySku = new Map();
  for (const row of pairs) {
    const a = index.stores.store1920.get(row.store1920.id);
    const b = index.stores.hamody.get(row.hamody.id);
    if (!a || !b) continue;
    const diff = diffPrints(a, b, categoryMaps[0], categoryMaps[1]);
    if (diff.length) bySku.set(row.sku, diff);
  }
  const result = { rows: catalog.rows, bySku };
  index.result = result;
  writeDetailCache(index);
  return result;
}

export function peekDetailIndex(catalog) {
  const index = indexState();
  return index.result?.rows === catalog.rows ? index.result : null;
}

export function warmDetailIndex(catalog) {
  return getDetailIndex(catalog).catch(() => null);
}

export async function getDetailIndex(catalog) {
  const index = indexState();
  if (index.result?.rows === catalog.rows) return index.result;
  while (index.job) {
    await index.job.catch(() => null);
    if (index.result?.rows === catalog.rows) return index.result;
  }
  index.job = buildIndex(catalog).finally(() => { index.job = null; });
  return index.job;
}

function preview(field, value, storeId) {
  let out = field.kind === 'text' ? clean(value) : field.norm(value);
  if (field.kind === 'images' || field.kind === 'aplusImages') {
    const origin = storeId === 'hamody' ? 'https://www.hamody.com' : 'https://www.store1920.com';
    return {
      text: value.length ? `${value.length} ${value.length === 1 ? 'image' : 'images'}` : '',
      images: value.slice(0, 4).map((url) => (url.startsWith('/') && !url.startsWith('//') ? `${origin}${url}` : clean(url))),
    };
  }
  if (field.kind === 'words') out = value.join(', ');
  if (field.kind === 'badges') out = value.map(badgeLabel).join(', ');
  out = out.replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return { text: out };
}

function clipPair(a, b) {
  const clip = (value, start) => {
    if (value.length <= 600) return value;
    const part = value.slice(start, start + 600);
    return `${start ? '…' : ''}${part}${start + 600 < value.length ? '…' : ''}`;
  };
  if (a.text.length <= 600 && b.text.length <= 600) return [a, b];
  let i = 0;
  while (i < a.text.length && a.text[i] === b.text[i]) i += 1;
  const start = i > 400 ? i - 150 : 0;
  return [{ ...a, text: clip(a.text, start) }, { ...b, text: clip(b.text, start) }];
}

function categoryNames(product, categories) {
  return categoryIds(product).map((id) => categories.get(id)).filter(Boolean);
}

export function describeDetails(store1920, hamody, categories) {
  return diffDetails(store1920, hamody, categories).map((key) => {
    const fields = [];
    if (key === 'categories') {
      const names = (id, product) => ({ text: categoryNames(product, categories[id]).map((cat) => cat.name || cat.slug).join(', ') });
      fields.push({ label: 'Categories', store1920: names('store1920', store1920), hamody: names('hamody', hamody) });
    }
    for (const field of GROUPS[key]) {
      const a = field.read(store1920);
      const b = field.read(hamody);
      if (field.norm(a) === field.norm(b)) continue;
      const [left, right] = clipPair(preview(field, a, 'store1920'), preview(field, b, 'hamody'));
      fields.push({ label: field.label, store1920: left, hamody: right });
    }
    return { key, label: detailLabel(key), fields };
  });
}

export function matchCategory(source, targetCategories) {
  const key = categoryKey(source);
  const rows = [...targetCategories.values()];
  return rows.find((row) => categoryKey(row) === key && row.slug === source.slug)
    || rows.find((row) => categoryKey(row) === key)
    || null;
}

export function sourceCategories(product, categories) {
  const primary = str(product.category?._id || product.category).trim();
  const ids = categoryIds(product);
  if (ids.includes(primary)) ids.sort((a, b) => (a === primary ? -1 : b === primary ? 1 : 0));
  return ids.map((id) => categories.get(id)).filter(Boolean);
}

export function detailPatch({ source, target, groups, mode, tools }) {
  const $set = {};
  const $attrs = {};
  const html = (value) => tools.html(value);
  for (const group of groups) {
    for (const field of GROUPS[group] || []) {
      const from = field.read(source);
      const to = field.read(target);
      const a = field.norm(from);
      const b = field.norm(to);
      if (a === b) continue;
      if (mode === 'fill' && (b || !a)) continue;
      if (mode === 'keep' && !a) continue;
      if (field.key === 'name' && !a) continue;
      const key = field.key;
      if (field.kind === 'text') {
        const value = html(from);
        if (ATTR_ONLY.has(key)) $attrs[key] = value;
        else {
          $set[key] = value;
          if (ATTR_MIRROR.has(key) && (attr(target, key) !== undefined || attr(source, key) !== undefined)) $attrs[key] = value;
          else if (attr(target, key)) $attrs[key] = value;
        }
      } else if (field.kind === 'number') {
        $set[key] = from;
        if (attr(target, key)) $attrs[key] = from;
      } else if (field.kind === 'words') {
        $set[key] = from;
      } else if (field.kind === 'badges') {
        $attrs.badges = from;
      } else if (field.kind === 'specs') {
        if (key === 'specTableRows') {
          $set.specTableRows = from;
          $attrs.specRows = from;
          if (Array.isArray(source.specTableColumns) && source.specTableColumns.length) {
            $set.specTableColumns = source.specTableColumns;
            if (attr(target, 'specTableColumns') !== undefined) $attrs.specTableColumns = source.specTableColumns;
          }
        } else {
          $attrs.specRowsAr = from;
        }
      } else if (field.kind === 'images') {
        const main = tools.images(images(source.images));
        const extra = tools.images(images(source.externalImages));
        $set.images = main.length ? main : extra;
        $set.externalImages = extra;
      } else if (field.kind === 'aplusImages') {
        $set[key] = tools.images(from);
      }
    }
  }
  if (Object.keys($attrs).length) {
    const current = target.attributes;
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      for (const [key, value] of Object.entries($attrs)) $set[`attributes.${key}`] = value;
    } else {
      $set.attributes = $attrs;
    }
  }
  return $set;
}
