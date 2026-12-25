import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { invalidateCompareCache } from '@/lib/compareCache';
import { applySalePrice, normalizePriceRule } from '@/lib/priceRule';
import { normalizeCopyOptions } from '@/lib/copyOptions';

const DETAIL_FIELDS = [
  'name', 'nameAr', 'description', 'descriptionAr',
  'shortDescription', 'shortDescriptionAr', 'shortDescription2',
  'aPlusDesktop', 'aPlusMobile', 'aPlusDesktopAr', 'aPlusMobileAr',
  'specTableEnabled', 'specTableColumns', 'specTableRows',
  'AED', 'price', 'costPrice', 'appDiscountEnabled', 'appDiscountType', 'appDiscountValue',
  'inStock', 'stockQuantity', 'hasVariants', 'variants',
  'attributes', 'hasBulkPricing', 'bulkPricing', 'fastDelivery', 'freeShippingEligible',
  'hsCode', 'originCountry', 'shippingWeightKg', 'useProductsPath', 'allowReturn', 'allowReplacement',
  'imageAspectRatio', 'cardVideoPreviewEnabled', 'cardVideoPreviewDelaySec', 'tags',
  'seoTitle', 'seoH1', 'seoH1Ar', 'seoDescription', 'seoKeywords',
  'barcode', 'customShippingCharge', 'customShippingCharges', 'customShippingDays',
  'codDisabledOutsideUae', 'enableFBT', 'fbtBundleDiscount', 'fbtBundlePrice',
];

const IMAGE_FIELDS = ['images', 'externalImages', 'aPlusDesktopImages', 'aPlusMobileImages'];

const CATEGORY_COPY_FIELDS = [
  'name', 'nameAr', 'slug', 'description', 'descriptionAr', 'image', 'url',
  'level', 'metaTitle', 'metaDescription', 'isActive', 'sortOrder',
  'bannerAr', 'bannerEn', 'bannerMobileAr', 'bannerMobileEn',
  'bannerTabletAr', 'bannerTabletEn', 'introHtml', 'seoDescription', 'seoTitle',
];

const SUPPLIER_COPY_FIELDS = [
  'name', 'contactName', 'email', 'phone', 'company', 'address', 'city',
  'country', 'notes', 'isActive', 'trn',
];

const BRAND_COPY_FIELDS = [
  'name', 'nameAr', 'slug', 'description', 'descriptionAr', 'image',
  'bannerEn', 'bannerAr', 'bannerTabletEn', 'bannerTabletAr',
  'bannerMobileEn', 'bannerMobileAr', 'metaTitle', 'metaDescription',
  'seoTitle', 'seoDescription', 'introHtml',
];

const CATEGORY_IMAGE_FIELDS = [
  'image', 'bannerEn', 'bannerAr', 'bannerTabletEn', 'bannerTabletAr',
  'bannerMobileEn', 'bannerMobileAr',
];

const BRAND_IMAGE_FIELDS = [
  'image', 'bannerEn', 'bannerAr', 'bannerTabletEn', 'bannerTabletAr',
  'bannerMobileEn', 'bannerMobileAr',
];

function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/(^-|-$)+/g, '') || 'product';
}

function rawImageValue(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry.trim();
  if (typeof entry === 'object') {
    return String(entry.url || entry.src || entry.path || entry.secure_url || entry.image || entry.imageUrl || '').trim();
  }
  return '';
}

function imageList(value) {
  if (Array.isArray(value)) return value;
  if (value) return [value];
  return [];
}

function uniqueUrls(urls) {
  const seen = new Set();
  const out = [];
  for (const url of urls) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function publicImageUrl(fromStore, entry) {
  let value = rawImageValue(entry);
  if (!value) return '';
  if (value.startsWith('//')) value = `https:${value}`;
  if (value.startsWith('/')) {
    const origin = fromStore === 'hamody' ? 'https://www.hamody.com' : 'https://www.store1920.com';
    value = `${origin}${value}`;
  }
  if (fromStore === 'hamody' && value.includes('hamody-uploads.s3')) {
    const key = value.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key.split('?')[0]}`;
  }
  return value;
}

function mapImages(fromStore, images) {
  return uniqueUrls(imageList(images).map((entry) => publicImageUrl(fromStore, entry)));
}

function collectGallery(fromStore, product) {
  const variantImages = [];
  for (const variant of Array.isArray(product?.variants) ? product.variants : []) {
    variantImages.push(variant?.image, variant?.imageUrl, ...imageList(variant?.images));
  }
  return uniqueUrls([
    ...mapImages(fromStore, product?.images),
    ...mapImages(fromStore, product?.externalImages),
    publicImageUrl(fromStore, product?.image),
    publicImageUrl(fromStore, product?.imageUrl),
    publicImageUrl(fromStore, product?.thumbnail),
    ...variantImages.map((entry) => publicImageUrl(fromStore, entry)),
  ]);
}

function rewriteImageFields(fromStore, source, fields) {
  const next = {};
  for (const field of fields) {
    if (source?.[field] !== undefined) next[field] = publicImageUrl(fromStore, source[field]);
  }
  return next;
}

function missingImagePatch(fromStore, source, target, fields) {
  const patch = {};
  for (const field of fields) {
    const sourceUrl = publicImageUrl(fromStore, source?.[field]);
    if (sourceUrl && !String(target?.[field] || '').trim()) patch[field] = sourceUrl;
  }
  return patch;
}

function mapVariants(fromStore, variants, priceRule, includeImages) {
  if (!Array.isArray(variants)) return [];
  return variants.map((variant) => {
    const next = { ...variant };
    if (includeImages) {
      if (next.image) next.image = publicImageUrl(fromStore, next.image);
      if (next.imageUrl) next.imageUrl = publicImageUrl(fromStore, next.imageUrl);
      if (next.images) next.images = mapImages(fromStore, next.images);
    } else {
      next.image = '';
      next.imageUrl = '';
      next.images = [];
    }
    if (next.price != null) next.price = applySalePrice(next.price, priceRule);
    if (next.costPrice != null) next.costPrice = money(next.costPrice);
    if (next.cost != null) next.cost = money(next.cost);
    if (next.zoho) {
      next.zoho = { itemId: null, sku: null, synced: false, syncedAt: null, lastError: null };
    }
    return next;
  });
}

function idCandidates(value) {
  const raw = String(value || '').trim();
  if (!raw) return [];
  const ids = [raw];
  if (ObjectId.isValid(raw) && String(new ObjectId(raw)) === raw) ids.push(new ObjectId(raw));
  return ids;
}

async function findById(db, collection, value) {
  const ids = idCandidates(value);
  if (!ids.length) return null;
  return db.collection(collection).findOne({ _id: { $in: ids } });
}

async function uniqueSlug(db, base) {
  const root = slugify(base);
  let slug = root;
  let n = 1;
  while (await db.collection('products').findOne({ slug }, { projection: { _id: 1 } })) {
    n += 1;
    slug = `${root}-${n}`;
  }
  return slug;
}

async function targetStoreId(db) {
  const sample = await db.collection('products').findOne({}, { projection: { storeId: 1 } });
  if (sample?.storeId) return sample.storeId;
  const store = await db.collection('stores').findOne({}, { projection: { _id: 1 } });
  return store?._id ? String(store._id) : '';
}

async function uniqueCategorySlug(db, base) {
  const root = slugify(base);
  let slug = root;
  let n = 1;
  while (await db.collection('categories').findOne({ slug }, { projection: { _id: 1 } })) {
    n += 1;
    slug = `${root}-${n}`;
  }
  return slug;
}

async function ensureCategory(fromStore, toStore, sourceCat, cache) {
  const cacheKey = String(sourceCat._id);
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const targetDb = await getStoreDb(toStore);
  const existing = await targetDb.collection('categories').findOne({
    $or: [
      ...(sourceCat.slug ? [{ slug: sourceCat.slug }] : []),
      ...(sourceCat.name ? [{ name: sourceCat.name }] : []),
    ],
  });
  if (existing?._id) {
    const id = String(existing._id);
    const patch = missingImagePatch(fromStore, sourceCat, existing, CATEGORY_IMAGE_FIELDS);
    if (Object.keys(patch).length) {
      patch.updatedAt = new Date();
      await targetDb.collection('categories').updateOne({ _id: existing._id }, { $set: patch });
    }
    cache.set(cacheKey, id);
    return id;
  }

  let parentId = null;
  if (sourceCat.parentId) {
    const sourceDb = await getStoreDb(fromStore);
    const parent = await findById(sourceDb, 'categories', sourceCat.parentId);
    if (parent) parentId = await ensureCategory(fromStore, toStore, parent, cache);
  }

  const now = new Date();
  const doc = {};
  for (const field of CATEGORY_COPY_FIELDS) {
    if (sourceCat[field] !== undefined) doc[field] = sourceCat[field];
  }
  doc._id = new ObjectId().toString();
  doc.slug = await uniqueCategorySlug(targetDb, sourceCat.slug || sourceCat.name || 'category');
  Object.assign(doc, rewriteImageFields(fromStore, sourceCat, CATEGORY_IMAGE_FIELDS));
  doc.parentId = parentId;
  doc.storeId = await targetStoreId(targetDb);
  doc.createdAt = now;
  doc.updatedAt = now;
  await targetDb.collection('categories').insertOne(doc);
  cache.set(cacheKey, doc._id);
  return doc._id;
}

async function mapCategories(fromStore, toStore, product, createMissing) {
  const sourceDb = await getStoreDb(fromStore);
  const sourceIds = [...new Set([
    ...(Array.isArray(product.categories) ? product.categories : []),
    product.category,
  ].map((value) => String(value || '').trim()).filter(Boolean))];

  if (!sourceIds.length) return { category: '', categories: [], mapped: false };

  const cache = new Map();
  const mapped = [];
  for (const sourceId of sourceIds) {
    const source = await findById(sourceDb, 'categories', sourceId);
    if (!source) continue;
    if (createMissing) {
      mapped.push(await ensureCategory(fromStore, toStore, source, cache));
      continue;
    }
    const targetDb = await getStoreDb(toStore);
    const match = await targetDb.collection('categories').findOne({
      $or: [
        ...(source.slug ? [{ slug: source.slug }] : []),
        ...(source.name ? [{ name: source.name }] : []),
      ],
    }, { projection: { _id: 1 } });
    if (match?._id) mapped.push(String(match._id));
  }

  const unique = [...new Set(mapped.filter(Boolean))];
  return {
    category: unique[0] || '',
    categories: unique,
    mapped: unique.length > 0,
  };
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findSupplierByName(db, name) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  return db.collection('suppliers').findOne({
    name: new RegExp(`^${escapeRegex(clean)}$`, 'i'),
  });
}

async function ensureSupplier(fromStore, toStore, sourceSupplier) {
  const name = String(sourceSupplier?.name || sourceSupplier?.company || '').trim();
  if (!name) return null;
  const targetDb = await getStoreDb(toStore);
  const existing = await findSupplierByName(targetDb, name);
  if (existing?._id) return existing;

  const now = new Date();
  const doc = {};
  for (const field of SUPPLIER_COPY_FIELDS) {
    if (sourceSupplier[field] !== undefined) doc[field] = sourceSupplier[field];
  }
  doc.name = name;
  doc.storeId = await targetStoreId(targetDb);
  doc.createdAt = now;
  doc.updatedAt = now;
  const inserted = await targetDb.collection('suppliers').insertOne(doc);
  return { ...doc, _id: inserted.insertedId };
}

async function mapSuppliers(fromStore, toStore, product) {
  const sourceDb = await getStoreDb(fromStore);
  const sourceIds = [...new Set([
    ...(Array.isArray(product.supplierIds) ? product.supplierIds : []),
    product.supplierId,
  ].map((value) => String(value || '').trim()).filter(Boolean))];
  const sourceNames = [...new Set([
    ...(Array.isArray(product.supplierNames) ? product.supplierNames : []),
    product.supplierName,
  ].map((value) => String(value || '').trim()).filter(Boolean))];

  const mapped = [];
  const seen = new Set();
  function remember(target) {
    const key = String(target?._id || '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    mapped.push(target);
  }

  for (const sourceId of sourceIds) {
    const source = await findById(sourceDb, 'suppliers', sourceId);
    if (!source) continue;
    remember(await ensureSupplier(fromStore, toStore, source));
  }

  for (const name of sourceNames) {
    const source = await findSupplierByName(sourceDb, name);
    remember(await ensureSupplier(fromStore, toStore, source || {
      name,
      company: name,
      isActive: true,
    }));
  }

  return {
    supplierId: mapped[0]?._id || null,
    supplierName: mapped[0]?.name || '',
    supplierIds: mapped.map((item) => item._id),
    supplierNames: mapped.map((item) => item.name).filter(Boolean),
  };
}

async function uniqueBrandSlug(db, base) {
  const root = slugify(base);
  let slug = root;
  let n = 1;
  while (await db.collection('brandpages').findOne({ slug }, { projection: { _id: 1 } })) {
    n += 1;
    slug = `${root}-${n}`;
  }
  return slug;
}

async function mapBrand(fromStore, toStore, product) {
  const brand = String(product.brand || '').trim();
  const brandAr = String(product.brandAr || '').trim();
  if (!brand) return { brand: '', brandAr };

  const sourceDb = await getStoreDb(fromStore);
  const targetDb = await getStoreDb(toStore);
  const sourcePage = await sourceDb.collection('brandpages').findOne({
    $or: [
      { name: new RegExp(`^${escapeRegex(brand)}$`, 'i') },
      { slug: slugify(brand) },
    ],
  });

  const existing = await targetDb.collection('brandpages').findOne({
    $or: [
      { name: new RegExp(`^${escapeRegex(brand)}$`, 'i') },
      ...(sourcePage?.slug ? [{ slug: sourcePage.slug }] : [{ slug: slugify(brand) }]),
    ],
  });

  if (existing?._id && sourcePage) {
    const patch = missingImagePatch(fromStore, sourcePage, existing, BRAND_IMAGE_FIELDS);
    if (Object.keys(patch).length) {
      patch.updatedAt = new Date();
      if (patch.image) patch.imageUpdatedAt = new Date();
      await targetDb.collection('brandpages').updateOne({ _id: existing._id }, { $set: patch });
    }
  } else if (!existing) {
    const now = new Date();
    const doc = {};
    for (const field of BRAND_COPY_FIELDS) {
      if (sourcePage?.[field] !== undefined) doc[field] = sourcePage[field];
    }
    doc.name = sourcePage?.name || brand;
    doc.nameAr = sourcePage?.nameAr || brandAr;
    doc.slug = await uniqueBrandSlug(targetDb, sourcePage?.slug || sourcePage?.name || brand);
    Object.assign(doc, rewriteImageFields(fromStore, sourcePage || {}, BRAND_IMAGE_FIELDS));
    doc.storeId = await targetStoreId(targetDb);
    doc.createdAt = now;
    doc.updatedAt = now;
    if (doc.image) doc.imageUpdatedAt = now;
    await targetDb.collection('brandpages').insertOne(doc);
  }

  return {
    brand: existing?.name || sourcePage?.name || brand,
    brandAr: brandAr || sourcePage?.nameAr || '',
  };
}

function sendFilterQuery(filters = {}) {
  const clauses = [];
  const search = String(filters.q || '').trim();
  if (search) {
    const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    clauses.push({ $or: [{ name: regex }, { sku: regex }, { brand: regex }] });
  }
  if (filters.stock === 'low') clauses.push({ stockQuantity: { $gt: 0, $lt: 20 } });
  if (filters.stock === 'out') clauses.push({ $or: [{ inStock: false }, { stockQuantity: { $lte: 0 } }] });
  if (filters.stock === 'in') clauses.push({ inStock: { $ne: false }, stockQuantity: { $gt: 0 } });
  if (filters.published === 'yes') clauses.push({ published: { $ne: false } });
  if (filters.published === 'no') clauses.push({ published: false });
  return clauses.length ? { $and: clauses } : {};
}

function serializeSendItem(fromStore, toStore, product) {
  return {
    sku: String(product.sku || '').trim(),
    name: product.name || '',
    price: money(product.price),
    fromStore,
    toStore,
    imageCount: collectGallery(fromStore, product).length,
    supplierName: String(product.supplierName || (Array.isArray(product.supplierNames) ? product.supplierNames[0] : '') || '').trim(),
    brand: String(product.brand || '').trim(),
    costPrice: money(product.costPrice),
    variantCount: Array.isArray(product.variants) ? product.variants.length : 0,
  };
}

export async function listSendCandidates({
  fromStore,
  toStore,
  scope = 'missing',
  sku,
  items,
  filters = {},
  offset = 0,
  limit = 200,
}) {
  if (!STORES[fromStore] || !STORES[toStore]) throw new Error('Choose both stores');
  if (fromStore === toStore) throw new Error('Choose two different stores');

  const sourceDb = await getStoreDb(fromStore);
  const targetDb = await getStoreDb(toStore);
  const start = Math.max(0, Number(offset) || 0);
  const pageSize = Math.min(200, Math.max(1, Number(limit) || 200));

  if (scope === 'one') {
    const cleanSku = String(sku || '').trim();
    if (!cleanSku) throw new Error('Enter a SKU');
    const product = await sourceDb.collection('products').findOne({ sku: cleanSku });
    if (!product) throw new Error(`SKU ${cleanSku} was not found on ${STORES[fromStore].name}`);
    const existing = await targetDb.collection('products').findOne({ sku: cleanSku }, { projection: { _id: 1 } });
    return {
      count: existing ? 0 : 1,
      alreadyOnTarget: existing ? 1 : 0,
      items: existing ? [] : [serializeSendItem(fromStore, toStore, product)],
    };
  }

  if (scope === 'selected') {
    const selected = (Array.isArray(items) ? items : [])
      .map((item) => ({
        sku: String(item.sku || '').trim(),
        name: item.name || '',
        price: money(item.price),
        fromStore: item.fromStore || fromStore,
        toStore: item.toStore || toStore,
      }))
      .filter((item) => item.sku);
    return {
      count: selected.length,
      alreadyOnTarget: 0,
      items: selected.slice(start, start + pageSize),
    };
  }

  const query = sendFilterQuery(scope === 'all' ? {} : filters);
  const sourceProducts = await sourceDb.collection('products')
    .find(query, { projection: { sku: 1, name: 1, price: 1, costPrice: 1, brand: 1, images: 1, externalImages: 1, image: 1, supplierName: 1, supplierNames: 1, variants: 1 } })
    .toArray();
  const targetSkus = new Set(
    (await targetDb.collection('products').distinct('sku'))
      .map((value) => String(value || '').trim())
      .filter(Boolean),
  );

  const withSku = sourceProducts
    .map((product) => serializeSendItem(fromStore, toStore, product))
    .filter((item) => item.sku);
  const alreadyOnTarget = withSku.filter((item) => targetSkus.has(item.sku)).length;
  const missing = withSku.filter((item) => !targetSkus.has(item.sku));

  return {
    count: missing.length,
    alreadyOnTarget,
    items: missing.slice(start, start + pageSize),
  };
}

export async function getProductDetail(storeId, productId) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  if (!ObjectId.isValid(productId)) throw new Error('Invalid product id');
  const db = await getStoreDb(storeId);
  const product = await db.collection('products').findOne({ _id: new ObjectId(productId) });
  if (!product) return null;
  return {
    id: String(product._id),
    storeId,
    storeName: STORES[storeId].name,
    name: product.name || '',
    brand: product.brand || '',
    sku: product.sku || '',
    price: money(product.price),
    compareAt: money(product.AED),
    stockQuantity: Number(product.stockQuantity || 0),
    published: product.published !== false,
    inStock: product.inStock !== false,
    shortDescription: product.shortDescription || '',
    description: product.description || '',
  };
}

export async function updateProduct(storeId, productId, patch) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  if (!ObjectId.isValid(productId)) throw new Error('Invalid product id');

  const update = { updatedAt: new Date() };
  if (patch.name != null) update.name = String(patch.name).trim();
  if (patch.brand != null) update.brand = String(patch.brand).trim();
  if (patch.price != null) update.price = money(patch.price);
  if (patch.compareAt != null) update.AED = money(patch.compareAt);
  if (patch.stockQuantity != null) {
    update.stockQuantity = Math.max(0, Number(patch.stockQuantity) || 0);
    update.inStock = update.stockQuantity > 0;
    update.stockUpdatedAt = new Date();
  }
  if (patch.inStock != null) update.inStock = Boolean(patch.inStock);
  if (patch.published != null) update.published = Boolean(patch.published);
  if (patch.shortDescription != null) update.shortDescription = String(patch.shortDescription);
  if (patch.description != null) update.description = String(patch.description);

  if (!update.name && patch.name != null) throw new Error('Product name is required');

  const db = await getStoreDb(storeId);
  const result = await db.collection('products').updateOne(
    { _id: new ObjectId(productId) },
    { $set: update },
  );
  if (!result.matchedCount) throw new Error('Product not found');
  invalidateCompareCache();
  return getProductDetail(storeId, productId);
}

function roundMoney(value) {
  return Math.round(money(value) * 100) / 100;
}

export function nextBulkPrice(current, { mode, unit, value }) {
  const base = money(current);
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Enter a price of 0 or more');
  if (mode === 'set') return roundMoney(amount);
  return applySalePrice(base, { mode, unit, value: amount });
}

export async function bulkUpdatePrices(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('Select at least one product');
  if (items.length > 5000) throw new Error('Too many products in one price change');

  const updated = [];
  const errors = [];
  for (const item of items) {
    try {
      if (!STORES[item.storeId]) throw new Error('Unknown store');
      if (!ObjectId.isValid(item.productId)) throw new Error('Invalid product id');
      const price = roundMoney(item.price);
      if (price < 0) throw new Error('Price cannot be negative');
      const db = await getStoreDb(item.storeId);
      const result = await db.collection('products').updateOne(
        { _id: new ObjectId(item.productId) },
        { $set: { price, updatedAt: new Date() } },
      );
      if (!result.matchedCount) throw new Error('Product not found');
      updated.push({ storeId: item.storeId, productId: item.productId, price });
    } catch (error) {
      errors.push({
        storeId: item.storeId,
        productId: item.productId,
        error: error?.message || 'Could not update price',
      });
    }
  }
  if (updated.length) invalidateCompareCache();
  return { ok: errors.length === 0, updated: updated.length, errors };
}

export async function copyProductToStore({
  sku,
  fromStore,
  toStore,
  priceRule,
  copyOptions,
  invalidate = true,
}) {
  if (!STORES[fromStore] || !STORES[toStore]) throw new Error('Unknown store');
  if (fromStore === toStore) throw new Error('Choose the other store');
  const sourceSku = String(sku || '').trim();
  if (!sourceSku) throw new Error('SKU is required');

  const options = normalizeCopyOptions(copyOptions);
  const targetSku = options.includeSku ? (options.targetSku || sourceSku) : options.targetSku;
  if (!targetSku) throw new Error('Enter a SKU for the other store');

  const sourceDb = await getStoreDb(fromStore);
  const targetDb = await getStoreDb(toStore);
  const source = await sourceDb.collection('products').findOne({ sku: sourceSku });
  if (!source) throw new Error(`SKU ${sourceSku} was not found on ${STORES[fromStore].name}`);

  const existing = await targetDb.collection('products').findOne({ sku: targetSku }, { projection: { _id: 1, name: 1 } });
  if (existing) throw new Error(`SKU ${targetSku} already exists on ${STORES[toStore].name}`);

  const categories = options.includeCategories
    ? await mapCategories(fromStore, toStore, source, true)
    : { category: '', categories: [], mapped: false };
  const images = options.includeImages ? collectGallery(fromStore, source) : [];
  const now = new Date();
  const doc = {
    name: source.name || '',
    price: money(source.price),
    AED: money(source.AED),
    inStock: source.inStock !== false,
    stockQuantity: Number(source.stockQuantity || 0),
  };

  if (options.includeDetails) {
    for (const field of DETAIL_FIELDS) {
      if (source[field] !== undefined) doc[field] = source[field];
    }
  }

  const rule = normalizePriceRule(priceRule);
  if (rule.mode !== 'keep' && rule.value < 0) throw new Error('Enter a price change of 0 or more');
  doc.price = applySalePrice(source.price, rule);
  doc.sku = targetSku;
  if (options.includeImages) {
    doc.images = images;
    doc.externalImages = mapImages(fromStore, source.externalImages);
    doc.aPlusDesktopImages = mapImages(fromStore, source.aPlusDesktopImages);
    doc.aPlusMobileImages = mapImages(fromStore, source.aPlusMobileImages);
  } else {
    for (const field of IMAGE_FIELDS) doc[field] = [];
  }
  doc.costPrice = options.includeCost ? money(source.costPrice) : 0;
  doc.variants = options.includeVariants
    ? mapVariants(fromStore, source.variants, rule, options.includeImages)
    : [];
  doc.hasVariants = Boolean(options.includeVariants && doc.variants.length);
  doc.slug = await uniqueSlug(targetDb, source.slug || source.name || targetSku);
  doc.storeId = await targetStoreId(targetDb);
  doc.category = categories.category;
  doc.categories = categories.categories;
  const suppliers = options.includeSupplier
    ? await mapSuppliers(fromStore, toStore, source)
    : { supplierId: null, supplierName: '', supplierIds: [], supplierNames: [] };
  doc.supplierId = suppliers.supplierId;
  doc.supplierName = suppliers.supplierName;
  doc.supplierIds = suppliers.supplierIds;
  doc.supplierNames = suppliers.supplierNames;
  const brand = options.includeBrand
    ? await mapBrand(fromStore, toStore, source)
    : { brand: '', brandAr: '' };
  doc.brand = brand.brand;
  doc.brandAr = brand.brandAr;
  doc.needsReview = !categories.mapped || images.length === 0;
  doc.published = Boolean(source.published !== false && categories.mapped && images.length > 0);
  doc.soldCount = 0;
  doc.zoho = {
    itemId: null,
    sku: null,
    synced: false,
    syncedAt: null,
    lastError: null,
    locationId: null,
    locationName: null,
  };
  doc.createdAt = now;
  doc.updatedAt = now;
  doc.stockUpdatedAt = now;
  if (!doc.description) doc.description = doc.shortDescription || doc.name || targetSku;
  if (!doc.name) throw new Error('Source product has no name');

  const inserted = await targetDb.collection('products').insertOne(doc);
  if (invalidate) invalidateCompareCache();
  return {
    ok: true,
    sku: targetSku,
    fromStore,
    toStore,
    productId: String(inserted.insertedId),
    published: doc.published,
    needsReview: doc.needsReview,
    categoryMapped: categories.mapped,
    copiedImages: images.length,
    copiedSupplier: Boolean(suppliers.supplierName),
    copiedBrand: Boolean(brand.brand),
    copiedCost: options.includeCost ? money(doc.costPrice) : 0,
    copiedVariants: doc.variants.length,
    fromPrice: money(source.price),
    price: money(doc.price),
  };
}

export async function copyProductsToStore({ items, priceRule, copyOptions }) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) throw new Error('Select at least one product to send');
  if (list.length > 200) throw new Error('Send up to 200 products at a time');

  const sent = [];
  const errors = [];
  for (const item of list) {
    try {
      const result = await copyProductToStore({
        sku: item.sku,
        fromStore: item.fromStore,
        toStore: item.toStore,
        priceRule,
        copyOptions,
        invalidate: false,
      });
      sent.push(result);
    } catch (error) {
      errors.push({
        sku: item.sku,
        fromStore: item.fromStore,
        error: error?.message || 'Could not send product',
      });
    }
  }
  if (sent.length) invalidateCompareCache();
  return {
    ok: errors.length === 0,
    sent: sent.length,
    unpublished: sent.filter((item) => !item.published).length,
    errors,
    samples: sent.slice(0, 4),
  };
}
