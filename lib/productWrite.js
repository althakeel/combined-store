import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { invalidateCompareCache } from '@/lib/compareCache';
import { mirrorStockToOtherStore, noteStockChange, syncSharedStock } from '@/lib/crossStoreStock';
import { applySalePrice, normalizePriceRule } from '@/lib/priceRule';
import { normalizeCopyOptions } from '@/lib/copyOptions';
import { resolveAPlusImageList } from '@/lib/aPlusContent';
import { categoryFilter, withCategoryFilter } from '@/lib/bulkCategories';
import { autofillFromImage, matchCategorySlugs } from '@/lib/productAiAutofill';
import {
  DETAIL_WRITE_PROJECTION, describeDetails, detailPatch, diffDetails, loadCategories, matchCategory, sourceCategories,
} from '@/lib/detailCompare';
import { DETAIL_LABELS } from '@/lib/detailGroups';
import { variantSkus } from '@/lib/variantSearch';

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
    clauses.push({ $or: [{ name: regex }, { sku: regex }, { 'variants.sku': regex }, { brand: regex }] });
  }
  if (filters.stock === 'low') clauses.push({ stockQuantity: { $gt: 0, $lt: 20 } });
  if (filters.stock === 'out') clauses.push({ $or: [{ inStock: false }, { stockQuantity: { $lte: 0 } }] });
  if (filters.stock === 'in') clauses.push({ inStock: { $ne: false }, stockQuantity: { $gt: 0 } });
  if (filters.published === 'yes') clauses.push({ published: { $ne: false } });
  if (filters.published === 'no') clauses.push({ published: false });
  const belowAmount = Number(filters.belowAmount);
  if (filters.belowAmount !== '' && filters.belowAmount != null && Number.isFinite(belowAmount) && belowAmount >= 0) {
    if (filters.belowKind === 'price') clauses.push({ price: { $lt: belowAmount } });
    if (filters.belowKind === 'stock') clauses.push({ stockQuantity: { $lt: belowAmount } });
  }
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

  const query = scope === 'all' ? {} : withCategoryFilter(sendFilterQuery(filters), await categoryFilter(fromStore, filters?.category));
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

function attr(product, key, fallback = '') {
  const value = product?.attributes?.[key];
  if (value == null || value === '') return fallback;
  return value;
}

function textValue(value) {
  return value == null ? '' : String(value);
}

function specRows(value) {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    if (Array.isArray(row)) return [textValue(row[0]), textValue(row[1])];
    if (row && typeof row === 'object') return [textValue(row.property || row.name || row[0]), textValue(row.value || row[1])];
    return [textValue(row), ''];
  });
}

async function categoryInfo(db, product) {
  const ids = [...new Set([product.category, ...(Array.isArray(product.categories) ? product.categories : [])].map((id) => String(id || '').trim()).filter(Boolean))];
  const options = await db.collection('categories').find({}).project({ name: 1, nameAr: 1, slug: 1, parentId: 1 }).toArray();
  const byId = new Map(options.map((row) => [String(row._id), row]));
  const selected = ids.map((id) => byId.get(id)).filter(Boolean);
  return {
    categoryIds: ids,
    categorySlugs: selected.map((row) => row.slug).filter(Boolean),
    categoryNames: selected.map((row) => row.name).filter(Boolean),
    categoryOptions: options.map((row) => ({
      id: String(row._id),
      name: row.name || '',
      nameAr: row.nameAr || '',
      slug: row.slug || '',
      parentId: String(row.parentId?._id || row.parentId || ''),
    })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function getProductDetail(storeId, productId) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  if (!ObjectId.isValid(productId)) throw new Error('Invalid product id');
  const db = await getStoreDb(storeId);
  const product = await db.collection('products').findOne({ _id: new ObjectId(productId) });
  if (!product) return null;
  const categories = await categoryInfo(db, product);
  const suppliers = await db.collection('suppliers').find({}).project({ name: 1 }).toArray().catch(() => []);
  const images = Array.isArray(product.images) ? product.images.filter(Boolean) : [];
  const group = activeGroup(storeId, product);
  const fbtProducts = await loadFbtProducts(db, storeId, group);
  const bundlePrice = Number(group.fbtBundlePrice);
  const bundleDiscount = Number(group.fbtBundleDiscount);
  return {
    id: String(product._id),
    storeId,
    storeName: STORES[storeId].name,
    name: product.name || '',
    nameAr: product.nameAr || '',
    slug: product.slug || '',
    useProductsPath: Boolean(product.useProductsPath),
    brand: product.brand || '',
    brandAr: product.brandAr || attr(product, 'brandAr'),
    sku: product.sku || '',
    barcode: product.barcode || attr(product, 'barcode'),
    price: money(product.price),
    compareAt: money(product.AED),
    costPrice: money(product.costPrice),
    priceAr: textValue(attr(product, 'priceAr')),
    AEDAr: textValue(attr(product, 'AEDAr')),
    stockQuantity: Number(product.stockQuantity || 0),
    published: product.published !== false,
    inStock: product.inStock !== false,
    soldCount: Number(product.soldCount || 0),
    fastDelivery: Boolean(product.fastDelivery),
    priceHistoryEnabled: Boolean(product.priceHistoryEnabled),
    freeShippingEligible: Boolean(product.freeShippingEligible),
    allowReturn: product.allowReturn !== false,
    allowReplacement: product.allowReplacement !== false,
    codDisabledOutsideUae: Boolean(product.codDisabledOutsideUae),
    hsCode: product.hsCode || '',
    originCountry: product.originCountry || '',
    shippingWeightKg: Number(product.shippingWeightKg || 0),
    lengthCm: Number(product.lengthCm || attr(product, 'lengthCm') || 0),
    widthCm: Number(product.widthCm || attr(product, 'widthCm') || 0),
    heightCm: Number(product.heightCm || attr(product, 'heightCm') || 0),
    shortDescription: product.shortDescription || '',
    shortDescriptionAr: product.shortDescriptionAr || attr(product, 'shortDescriptionAr'),
    shortDescription2: product.shortDescription2 || attr(product, 'shortDescription2'),
    shortDescription2Ar: textValue(attr(product, 'shortDescription2Ar')),
    description: product.description || '',
    descriptionAr: product.descriptionAr || '',
    aboutThisItemTitle: textValue(attr(product, 'aboutThisItemTitle', 'About this item')),
    aboutThisItemTitleAr: textValue(attr(product, 'aboutThisItemTitleAr', 'عن هذا المنتج')),
    descriptionTabTitle: textValue(attr(product, 'descriptionTabTitle', 'Description')),
    descriptionTabTitleAr: textValue(attr(product, 'descriptionTabTitleAr', 'الوصف')),
    specificationTabTitle: textValue(attr(product, 'specificationTabTitle', 'Specification')),
    specificationTabTitleAr: textValue(attr(product, 'specificationTabTitleAr', 'المواصفات')),
    specTableEnabled: product.specTableEnabled !== false && attr(product, 'specTableEnabled', true) !== false,
    specTableTitle: textValue(attr(product, 'specTableTitle', 'Product information')),
    specTableTitleAr: textValue(attr(product, 'specTableTitleAr', 'مواصفات المنتج')),
    specTableColumns: Array.isArray(product.specTableColumns) && product.specTableColumns.length ? product.specTableColumns : (attr(product, 'specTableColumns', ['Property', 'Value'])),
    specTableColumnsAr: attr(product, 'specTableColumnsAr', ['الخاصية', 'القيمة']),
    specTableRows: specRows(product.specTableRows?.length ? product.specTableRows : attr(product, 'specRows', [])),
    specTableRowsAr: specRows(attr(product, 'specRowsAr', [])),
    aPlusDesktop: product.aPlusDesktop || '',
    aPlusMobile: product.aPlusMobile || '',
    aPlusDesktopAr: product.aPlusDesktopAr || '',
    aPlusMobileAr: product.aPlusMobileAr || '',
    aPlusDesktopImages: resolveAPlusImageList(product.aPlusDesktopImages, product.aPlusDesktop),
    aPlusMobileImages: resolveAPlusImageList(product.aPlusMobileImages, product.aPlusMobile),
    aPlusDesktopImageUrls: resolveAPlusImageList(product.aPlusDesktopImages, product.aPlusDesktop).map((url) => detailImage(storeId, { images: [url] })),
    aPlusMobileImageUrls: resolveAPlusImageList(product.aPlusMobileImages, product.aPlusMobile).map((url) => detailImage(storeId, { images: [url] })),
    imageAspectRatio: product.imageAspectRatio || '1:1',
    cardVideoPreviewEnabled: product.cardVideoPreviewEnabled !== false,
    cardVideoPreviewDelaySec: Number(product.cardVideoPreviewDelaySec || 24),
    customShippingCharge: product.customShippingCharge == null ? '' : String(product.customShippingCharge),
    customShippingCharges: product.customShippingCharges && typeof product.customShippingCharges === 'object' ? product.customShippingCharges : {},
    customShippingDays: product.customShippingDays && typeof product.customShippingDays === 'object' ? product.customShippingDays : {},
    badges: Array.isArray(product.attributes?.badges) ? product.attributes.badges.map((badge) => (typeof badge === 'string' ? badge : (badge?.label || badge?.name || ''))).filter(Boolean) : [],
    hasBulkPricing: Boolean((product.hasBulkPricing && Array.isArray(product.bulkPricing) && product.bulkPricing.length) || bundlePacksFromProduct(product).length),
    bulkPricing: bundlePacksFromProduct(product),
    enableFBT: Boolean(group.enableFBT),
    fbtProducts,
    fbtBundlePrice: Number.isFinite(bundlePrice) && bundlePrice > 0 ? bundlePrice : '',
    fbtBundleDiscount: Number.isFinite(bundleDiscount) && bundleDiscount > 0 ? bundleDiscount : '',
    fbtPricingMode: Number.isFinite(bundlePrice) && bundlePrice > 0 ? 'fixed' : (Number.isFinite(bundleDiscount) && bundleDiscount > 0 ? 'percent' : 'none'),
    fbtSyncMainPrice: group.fbtSyncMainPrice === true,
    deliveredBy: textValue(attr(product, 'deliveredBy')),
    soldBy: textValue(attr(product, 'soldBy')),
    paymentInfo: textValue(attr(product, 'paymentInfo')),
    tags: Array.isArray(product.tags) ? product.tags : [],
    seoTitle: product.seoTitle || '',
    seoH1: product.seoH1 || '',
    seoH1Ar: product.seoH1Ar || '',
    seoDescription: product.seoDescription || '',
    seoKeywords: Array.isArray(product.seoKeywords) ? product.seoKeywords : [],
    images,
    image: detailImage(storeId, product),
    imageUrls: images.map((url) => detailImage(storeId, { images: [url] })),
    variants: Array.isArray(product.variants) ? product.variants.map((variant) => ({
      sku: variant.sku || '',
      title: variant.title || variant.name || '',
      price: money(variant.price),
      AED: money(variant.AED),
      stock: Number(variant.stockQuantity ?? variant.stock ?? 0),
      barcode: variant.barcode || '',
      options: variant.options && typeof variant.options === 'object' ? variant.options : {},
    })) : [],
    hasVariants: Boolean(product.hasVariants && Array.isArray(product.variants) && product.variants.length),
    supplierName: product.supplierName || (Array.isArray(product.supplierNames) ? product.supplierNames[0] : '') || '',
    supplierOptions: suppliers.map((row) => row.name).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    ...categories,
  };
}

export async function getProductFormOptions(storeId) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  const db = await getStoreDb(storeId);
  const categories = await categoryInfo(db, {});
  const suppliers = await db.collection('suppliers').find({}).project({ name: 1 }).toArray().catch(() => []);
  return {
    storeId,
    storeName: STORES[storeId].name,
    categoryOptions: categories.categoryOptions,
    supplierOptions: suppliers.map((row) => row.name).filter(Boolean).sort((a, b) => a.localeCompare(b)),
  };
}

const BUNDLE_META_KEYS = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle', 'option']);

function isBulkBundleVariant(variant) {
  const options = variant?.options && typeof variant.options === 'object' ? variant.options : {};
  if (options.bundleQty == null || options.bundleQty === '') return false;
  if (String(options.color || '').trim() || String(options.size || '').trim()) return false;
  return !Object.keys(options).some((key) => !BUNDLE_META_KEYS.has(key) && String(options[key] ?? '').trim());
}

function bundlePacksFromProduct(product) {
  if (Array.isArray(product?.bulkPricing) && product.bulkPricing.length) {
    return product.bulkPricing.map((row) => ({
      qty: Number(row.qty || row.quantity || 0),
      price: money(row.price || row.salePrice),
      AED: money(row.AED || row.regularPrice),
      label: row.label || row.title || '',
      tag: row.tag || '',
    }));
  }
  return (Array.isArray(product?.variants) ? product.variants : [])
    .filter(isBulkBundleVariant)
    .map((variant) => ({
      qty: Number(variant.options?.bundleQty || 0),
      price: money(variant.price),
      AED: money(variant.AED),
      label: variant.options?.bundleTitle || variant.title || variant.name || '',
      tag: variant.options?.tag || '',
    }))
    .filter((row) => row.qty > 0);
}

function hasOwnBundle(product) {
  return Boolean(product?.productBundle && typeof product.productBundle === 'object');
}

function isSplitBundle(storeId, product) {
  const bundle = storeId === 'store1920' && hasOwnBundle(product) ? product.productBundle : null;
  return Boolean(bundle?.enabled === true && Array.isArray(bundle.productIds) && bundle.productIds.length);
}

function activeGroup(storeId, product) {
  if (isSplitBundle(storeId, product)) {
    const bundle = product.productBundle;
    return {
      enableFBT: true,
      fbtProductIds: bundle.productIds,
      fbtBundlePrice: bundle.price,
      fbtBundleDiscount: bundle.discount,
      fbtAddonIcons: bundle.addonIcons,
      fbtSyncMainPrice: true,
    };
  }
  if (storeId === 'store1920' && hasOwnBundle(product)) return { ...product, fbtSyncMainPrice: false };
  return product;
}

function groupWrite(storeId, current, fbt) {
  if (storeId !== 'store1920') return fbt;
  const owned = hasOwnBundle(current);
  const asBundle = fbt.enableFBT && fbt.fbtSyncMainPrice;
  if (!asBundle) {
    if (!isSplitBundle(storeId, current)) return owned ? { ...fbt, fbtSyncMainPrice: false } : fbt;
    return { ...fbt, fbtSyncMainPrice: false, productBundle: { ...current.productBundle, enabled: false } };
  }
  const productBundle = {
    enabled: true,
    productIds: fbt.fbtProductIds,
    price: fbt.fbtBundlePrice,
    discount: fbt.fbtBundleDiscount,
    addonIcons: fbt.fbtAddonIcons.filter((icon) => /^https?:\/\//i.test(icon.imageUrl)),
  };
  if (owned) return { productBundle, fbtSyncMainPrice: false };
  return {
    productBundle,
    enableFBT: false,
    fbtProductIds: [],
    fbtBundlePrice: null,
    fbtBundleDiscount: null,
    fbtSyncMainPrice: false,
    fbtAddonIcons: [],
  };
}

async function loadFbtProducts(db, storeId, product) {
  const ids = (Array.isArray(product?.fbtProductIds) ? product.fbtProductIds : [])
    .map((id) => String(id || '').trim())
    .filter((id) => ObjectId.isValid(id));
  if (!ids.length) return [];
  const docs = await db.collection('products')
    .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } })
    .project({ name: 1, sku: 1, price: 1, images: 1, image: 1, externalImages: 1 })
    .toArray();
  const byId = Object.fromEntries(docs.map((doc) => [String(doc._id), doc]));
  const icons = Object.fromEntries(
    (Array.isArray(product?.fbtAddonIcons) ? product.fbtAddonIcons : [])
      .map((item) => [String(item?.productId || ''), String(item?.imageUrl || '').trim()])
      .filter(([id, url]) => id && url),
  );
  return ids.map((id) => byId[id]).filter(Boolean).map((doc) => ({
    id: String(doc._id),
    sku: doc.sku || '',
    name: doc.name || '',
    price: money(doc.price),
    image: detailImage(storeId, doc),
    addonIcon: icons[String(doc._id)] || '',
  }));
}

export async function searchStoreProducts(storeId, q, excludeId = '') {
  if (!STORES[storeId]) throw new Error('Unknown store');
  const db = await getStoreDb(storeId);
  const search = String(q || '').trim();
  const filter = {};
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { sku: rx }, { 'variants.sku': rx }, { brand: rx }, { tags: rx }];
  }
  if (ObjectId.isValid(excludeId)) filter._id = { $ne: new ObjectId(excludeId) };
  const rows = await db.collection('products')
    .find(filter)
    .project({ name: 1, sku: 1, price: 1, images: 1, image: 1, externalImages: 1 })
    .sort({ updatedAt: -1 })
    .limit(12)
    .toArray();
  return rows.map((doc) => ({
    id: String(doc._id),
    sku: doc.sku || '',
    name: doc.name || '',
    price: money(doc.price),
    image: detailImage(storeId, doc),
  }));
}

async function fbtPatchForStore(db, productId, patch) {
  if (patch.enableFBT == null && !Array.isArray(patch.fbtProducts)) return null;
  const enable = Boolean(patch.enableFBT);
  if (!enable) {
    return {
      enableFBT: false,
      fbtProductIds: [],
      fbtBundlePrice: null,
      fbtBundleDiscount: null,
      fbtSyncMainPrice: false,
      fbtAddonIcons: [],
    };
  }
  const selected = Array.isArray(patch.fbtProducts) ? patch.fbtProducts : [];
  if (!selected.length) throw new Error('Choose at least one bundle product');
  if (selected.length > 10) throw new Error('A maximum of 10 bundle products is allowed');

  const ids = [];
  const icons = [];
  for (const item of selected) {
    const sku = String(item?.sku || '').trim();
    let match = null;
    if (sku) match = await db.collection('products').findOne({ sku }, { projection: { _id: 1, sku: 1 } });
    if (!match && ObjectId.isValid(item?.id)) {
      match = await db.collection('products').findOne({ _id: new ObjectId(item.id) }, { projection: { _id: 1 } });
    }
    if (!match || String(match._id) === String(productId)) continue;
    const id = String(match._id);
    if (ids.includes(id)) continue;
    ids.push(id);
    const icon = String(item?.addonIcon || '').trim();
    if (icon) icons.push({ productId: id, imageUrl: icon });
  }
  if (!ids.length) {
    return {
      enableFBT: false,
      fbtProductIds: [],
      fbtBundlePrice: null,
      fbtBundleDiscount: null,
      fbtSyncMainPrice: false,
      fbtAddonIcons: [],
    };
  }

  const mode = patch.fbtPricingMode === 'fixed' || patch.fbtPricingMode === 'percent' ? patch.fbtPricingMode : 'none';
  const price = mode === 'fixed' && patch.fbtBundlePrice !== '' && patch.fbtBundlePrice != null ? money(patch.fbtBundlePrice) : null;
  const discount = mode === 'percent' && patch.fbtBundleDiscount !== '' && patch.fbtBundleDiscount != null ? Number(patch.fbtBundleDiscount) : null;
  if (price != null && price < 0) throw new Error('Bundle price must be a non-negative number');
  if (discount != null && (!Number.isFinite(discount) || discount < 0 || discount > 100)) {
    throw new Error('Bundle discount must be between 0 and 100');
  }
  return {
    enableFBT: true,
    fbtProductIds: ids,
    fbtBundlePrice: price,
    fbtBundleDiscount: discount,
    fbtSyncMainPrice: Boolean(patch.fbtSyncMainPrice),
    fbtAddonIcons: icons,
  };
}

function detailImage(storeId, product) {
  const images = Array.isArray(product?.images) ? product.images : [];
  let value = String(images.find(Boolean) || product?.image || (Array.isArray(product?.externalImages) ? product.externalImages.find(Boolean) : '') || '').trim();
  if (!value) return '';
  if (value.startsWith('//')) value = `https:${value}`;
  if (value.startsWith('/')) value = `${STORES[storeId].siteUrl}${value}`;
  if (storeId === 'hamody' && value.includes('hamody-uploads.s3')) {
    const key = value.split('.amazonaws.com/')[1];
    if (key) return `https://www.hamody.com/api/media/${key.split('?')[0]}`;
  }
  return value;
}

const TEXT_FIELDS = [
  'name', 'nameAr', 'slug', 'brand', 'brandAr', 'barcode', 'hsCode', 'originCountry',
  'shortDescription', 'shortDescriptionAr', 'shortDescription2', 'shortDescription2Ar', 'description', 'descriptionAr',
  'aPlusDesktop', 'aPlusMobile', 'aPlusDesktopAr', 'aPlusMobileAr',
  'seoTitle', 'seoH1', 'seoH1Ar', 'seoDescription', 'imageAspectRatio',
  'aboutThisItemTitle', 'aboutThisItemTitleAr',
];
const BOOL_FIELDS = [
  'published', 'inStock', 'useProductsPath', 'fastDelivery', 'priceHistoryEnabled',
  'freeShippingEligible', 'allowReturn', 'allowReplacement', 'codDisabledOutsideUae', 'specTableEnabled',
  'cardVideoPreviewEnabled', 'hasBulkPricing',
];
const NUMBER_FIELDS = ['price', 'costPrice', 'soldCount', 'shippingWeightKg', 'lengthCm', 'widthCm', 'heightCm', 'cardVideoPreviewDelaySec'];
const ATTR_FIELDS = [
  'brand', 'brandAr', 'shortDescription', 'shortDescriptionAr', 'shortDescription2', 'shortDescription2Ar',
  'aboutThisItemTitle', 'aboutThisItemTitleAr', 'descriptionTabTitle', 'descriptionTabTitleAr',
  'specificationTabTitle', 'specificationTabTitleAr', 'priceAr', 'AEDAr',
  'specTableEnabled', 'specTableTitle', 'specTableTitleAr', 'specTableColumns', 'specTableColumnsAr',
  'deliveredBy', 'soldBy', 'paymentInfo',
];

const SHIPPING_COUNTRIES = ['AE', 'SA', 'QA', 'KW', 'OM', 'BH'];

const PACK_LABEL_TITLE = /^(buy\s*)?\d+$|^(bundle(\s+of)?|qty)\s*\d+$/i;

function selectionOf(variant) {
  const options = variant?.options && typeof variant.options === 'object' ? variant.options : {};
  return Object.keys(options).sort().filter((key) => {
    const value = String(options[key] ?? '').trim();
    if (!value || ['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle'].includes(key)) return false;
    return !(key === 'title' && (PACK_LABEL_TITLE.test(value) || value === String(options.bundleTitle ?? '').trim()));
  }).map((key) => `${key}:${String(options[key]).trim()}`).join(',');
}

function variantIdentity(variant) {
  const sku = String(variant?.sku || '').trim();
  const pack = Number(variant?.options?.bundleQty) || 0;
  if (!pack) return sku;
  return `${sku}|${pack}|${selectionOf(variant)}`;
}

function mergeVariants(current, incoming) {
  const existing = Array.isArray(current) ? current : [];
  const used = new Set();
  const find = (test) => existing.find((item, i) => !used.has(i) && test(item));
  const matches = incoming.map((variant) => {
    const sku = String(variant?.sku || '').trim();
    const hit = sku ? find((item) => variantIdentity(item) === variantIdentity(variant)) : null;
    if (hit) used.add(existing.indexOf(hit));
    return hit;
  });
  return incoming.map((variant, index) => {
    const sku = String(variant?.sku || '').trim();
    let match = matches[index];
    if (!match) {
      match = (sku && find((item) => String(item?.sku || '').trim() === sku)) || (!used.has(index) && existing[index]) || null;
      if (match) used.add(existing.indexOf(match));
      else if (existing[index]) {
        const { _id, zoho, ...rest } = existing[index];
        match = String(existing[index].sku || '').trim() === sku ? { ...rest, ...(zoho ? { zoho } : {}) } : rest;
      } else {
        const sibling = sku && existing.find((item) => String(item?.sku || '').trim() === sku);
        match = sibling?.zoho ? { zoho: sibling.zoho } : {};
      }
    }
    const stock = Math.max(0, Number(variant?.stock ?? variant?.stockQuantity) || 0);
    return {
      ...match,
      sku,
      title: variant?.title || match.title || match.name || '',
      price: money(variant?.price),
      AED: money(variant?.AED ?? match.AED),
      stock,
      stockQuantity: stock,
      barcode: variant?.barcode != null ? String(variant.barcode) : (match.barcode || ''),
      options: variant?.options && typeof variant.options === 'object' && Object.keys(variant.options).length
        ? variant.options
        : (match.options || {}),
    };
  });
}

async function categoryIdsForSlugs(db, slugs) {
  const wanted = slugs.map((slug) => String(slug || '').trim()).filter(Boolean);
  if (!wanted.length) return [];
  const all = await db.collection('categories').find({}).project({ slug: 1, parentId: 1 }).toArray();
  const byId = new Map(all.map((row) => [String(row._id), row]));
  const bySlug = new Map(all.filter((row) => row.slug).map((row) => [String(row.slug), row]));
  const ids = [];
  const add = (row) => {
    if (!row) return;
    const id = String(row._id);
    if (ids.includes(id)) return;
    const parentId = row.parentId?._id || row.parentId;
    if (parentId) add(byId.get(String(parentId)));
    ids.push(id);
  };
  for (const slug of wanted) add(bySlug.get(slug));
  const primary = bySlug.get(wanted[0]);
  return { ids, category: primary ? String(primary._id) : (ids[0] || '') };
}

export async function updateProduct(storeId, productId, patch) {
  if (!STORES[storeId]) throw new Error('Unknown store');
  if (!ObjectId.isValid(productId)) throw new Error('Invalid product id');

  const db = await getStoreDb(storeId);
  const current = await db.collection('products').findOne({ _id: new ObjectId(productId) });
  if (!current) throw new Error('Product not found');

  const update = { updatedAt: new Date() };
  for (const field of TEXT_FIELDS) {
    if (patch[field] != null) update[field] = String(patch[field]).trim();
  }
  for (const field of BOOL_FIELDS) {
    if (patch[field] != null) update[field] = Boolean(patch[field]);
  }
  for (const field of NUMBER_FIELDS) {
    if (patch[field] != null && patch[field] !== '') update[field] = money(patch[field]);
  }
  if (patch.compareAt != null) update.AED = money(patch.compareAt);
  if (patch.stockQuantity != null) {
    update.stockQuantity = Math.max(0, Number(patch.stockQuantity) || 0);
    update.inStock = update.stockQuantity > 0;
    update.stockUpdatedAt = new Date();
  }
  if (Array.isArray(patch.tags)) update.tags = patch.tags.map((tag) => String(tag).trim()).filter(Boolean);
  if (Array.isArray(patch.seoKeywords)) update.seoKeywords = patch.seoKeywords.map((tag) => String(tag).trim()).filter(Boolean);
  const storeSpecific = !patch.sourceStoreId || patch.sourceStoreId === storeId || patch.applyStoreSpecific;
  const imageSource = patch.sourceStoreId && STORES[patch.sourceStoreId] ? patch.sourceStoreId : storeId;
  const mappedImages = (images) => (imageSource === storeId
    ? images.map((url) => String(url || '').trim()).filter(Boolean)
    : mapImages(imageSource, images));
  if (Array.isArray(patch.images)) update.images = mappedImages(patch.images);
  if (Array.isArray(patch.aPlusDesktopImages)) update.aPlusDesktopImages = mappedImages(patch.aPlusDesktopImages);
  if (Array.isArray(patch.aPlusMobileImages)) update.aPlusMobileImages = mappedImages(patch.aPlusMobileImages);
  if (Array.isArray(patch.specTableRows)) {
    update.specTableRows = specRows(patch.specTableRows);
    update['attributes.specRows'] = update.specTableRows;
  }
  if (Array.isArray(patch.specTableRowsAr)) update['attributes.specRowsAr'] = specRows(patch.specTableRowsAr);
  for (const field of ATTR_FIELDS) {
    if (patch[field] != null) update[`attributes.${field}`] = patch[field];
  }
  if (Array.isArray(patch.badges)) {
    update['attributes.badges'] = patch.badges.map((badge) => (typeof badge === 'string' ? { label: badge } : badge)).filter((badge) => String(badge?.label || '').trim());
  }
  if (patch.customShippingCharge != null) {
    update.customShippingCharge = patch.customShippingCharge === '' ? null : money(patch.customShippingCharge);
  }
  if (patch.customShippingCharges && typeof patch.customShippingCharges === 'object') {
    update.customShippingCharges = Object.fromEntries(
      SHIPPING_COUNTRIES
        .map((code) => [code, patch.customShippingCharges[code]])
        .filter(([, value]) => value !== '' && value != null && Number.isFinite(Number(value)))
        .map(([code, value]) => [code, money(value)]),
    );
  }
  if (patch.customShippingDays && typeof patch.customShippingDays === 'object') {
    update.customShippingDays = Object.fromEntries(
      SHIPPING_COUNTRIES
        .map((code) => [code, String(patch.customShippingDays[code] || '').trim()])
        .filter(([, value]) => Boolean(value)),
    );
  }
  if (Array.isArray(patch.bulkPricing)) {
    update.bulkPricing = patch.bulkPricing.map((row) => ({
      ...(row || {}),
      qty: Math.max(0, Number(row?.qty) || 0),
      price: money(row?.price),
      AED: money(row?.AED),
      label: String(row?.label || '').trim(),
      tag: String(row?.tag || '').trim(),
    })).filter((row) => row.qty > 0);
    update.hasBulkPricing = update.bulkPricing.length > 0;
  }
  if (Array.isArray(patch.variants)) {
    update.variants = mergeVariants(current.variants, patch.variants);
    update.hasVariants = update.variants.length > 0;
  }
  if (Array.isArray(patch.bulkPricing)) {
    const currentVariants = Array.isArray(update.variants) ? update.variants : (Array.isArray(current.variants) ? current.variants : []);
    const hasBundleVariants = currentVariants.some(isBulkBundleVariant);
    const bulkOnly = !currentVariants.length || currentVariants.every(isBulkBundleVariant);
    if (hasBundleVariants) {
      update.bulkPricing = currentVariants.filter(isBulkBundleVariant).map((variant) => ({
        qty: Number(variant.options?.bundleQty || 0),
        price: money(variant.price),
        AED: money(variant.AED),
        label: variant.options?.bundleTitle || variant.title || '',
        tag: variant.options?.tag || '',
      })).filter((row) => row.qty > 0);
      update.hasBulkPricing = update.bulkPricing.length > 0;
    } else if (currentVariants.length && currentVariants.every((variant) => Number(variant?.options?.bundleQty) > 0)) {
      if (!Array.isArray(current.bulkPricing) || !current.bulkPricing.length) {
        update.bulkPricing = [];
        update.hasBulkPricing = false;
      }
    } else if (bulkOnly) {
      update.variants = update.bulkPricing.map((pack) => {
        const match = currentVariants.find((variant) => Number(variant?.options?.bundleQty) === pack.qty) || {};
        const stock = Math.max(0, Number(match.stockQuantity ?? match.stock ?? current.stockQuantity) || 0);
        return {
          ...match,
          sku: match.sku || `${String(current.sku || patch.sku || 'SKU').trim()}-B${pack.qty}`,
          title: pack.label || `Bundle of ${pack.qty}`,
          price: pack.price,
          AED: pack.AED,
          stock,
          stockQuantity: stock,
          options: {
            ...(match.options || {}),
            bundleQty: pack.qty,
            bundleTitle: pack.label || `Bundle of ${pack.qty}`,
            tag: pack.tag || '',
          },
        };
      });
      update.hasVariants = update.variants.length > 0;
    }
  }
  if (Array.isArray(update.variants)) {
    const isPack = (variant) => Number(variant?.options?.bundleQty) > 0;
    const hadPacks = Array.isArray(current.variants) && current.variants.some(isPack);
    const hasPacks = update.variants.some(isPack);
    const savedType = String(current.attributes?.variantType || '').trim();
    if (hasPacks && (!hadPacks || savedType === 'simple' || savedType === 'variants')) {
      update.variants = update.variants.map((variant) => {
        const options = variant.options || {};
        if (!isPack(variant)) return variant;
        const label = String(options.bundleTitle || options.title || variant.title || '').trim();
        const next = { ...options, bundleQty: Number(options.bundleQty) };
        if (label) next.bundleTitle = label;
        return { ...variant, sku: variant.sku || String(patch.sku || current.sku || '').trim(), options: next };
      });
      update['attributes.variantType'] = update.variants.every((variant) => isPack(variant) && !selectionOf(variant)) ? 'bulk_bundles' : 'variant_bundles';
    } else if (hadPacks && !hasPacks) {
      update['attributes.variantType'] = update.variants.length ? 'variants' : 'simple';
    }
  }
  const fbtUpdate = await fbtPatchForStore(db, productId, patch);
  const keepHiddenBundle = storeId === 'store1920' && patch.sourceStoreId === 'hamody'
    && (isSplitBundle(storeId, current) || (!hasOwnBundle(current) && current.fbtSyncMainPrice === true && current.enableFBT));
  if (fbtUpdate && !keepHiddenBundle) Object.assign(update, groupWrite(storeId, current, fbtUpdate));
  if (patch.sku != null) {
    const sku = String(patch.sku).trim();
    if (sku && sku !== String(current.sku || '').trim()) {
      const taken = await db.collection('products').findOne({ sku, _id: { $ne: current._id } }, { projection: { _id: 1 } });
      if (taken) throw new Error(`SKU ${sku} already exists on ${STORES[storeId].name}`);
    }
    update.sku = sku;
  }
  if (storeSpecific && patch.slug != null) {
    const slug = String(patch.slug).trim();
    if (slug && slug !== String(current.slug || '').trim()) {
      const taken = await db.collection('products').findOne({ slug, _id: { $ne: current._id } }, { projection: { _id: 1 } });
      if (taken) throw new Error(`Slug ${slug} already exists on ${STORES[storeId].name}`);
    }
    update.slug = slug;
  } else {
    delete update.slug;
  }
  if (Array.isArray(patch.categorySlugs)) {
    const mapped = await categoryIdsForSlugs(db, patch.categorySlugs);
    update.categories = mapped.ids;
    update.category = mapped.category;
  }
  if (patch.supplierName != null) {
    const supplierName = String(patch.supplierName).trim();
    update.supplierName = supplierName;
    update.supplierNames = supplierName ? [supplierName] : [];
    if (!supplierName) {
      update.supplierId = null;
      update.supplierIds = [];
    } else {
      const supplier = await db.collection('suppliers').findOne({ name: supplierName });
      if (supplier) {
        update.supplierId = supplier._id;
        update.supplierIds = [supplier._id];
      }
    }
  }

  if (patch.name != null && !String(patch.name).trim()) throw new Error('Product name is required');

  await db.collection('products').updateOne({ _id: current._id }, { $set: update });
  if (patch.stockQuantity != null) {
    await mirrorStockToOtherStore(storeId, productId).catch((error) => {
      console.error('Could not mirror stock to the other store', error);
    });
  } else if (update.variants) {
    noteStockChange(storeId, productId);
    await syncSharedStock().catch((error) => {
      console.error('Could not sync variant stock to the other store', error);
    });
  }
  invalidateCompareCache();
  return getProductDetail(storeId, productId);
}

function rewriteHtmlUrls(fromStore, html) {
  return String(html || '').replace(/https?:\/\/[^\s"'<>]+/g, (url) => publicImageUrl(fromStore, url));
}

function patchForStore(patch, storeId) {
  const source = patch.sourceStoreId;
  const next = { ...patch };
  if (!source || source === storeId) return next;
  if (Array.isArray(patch.images)) next.images = mapImages(source, patch.images);
  if (Array.isArray(patch.aPlusDesktopImages)) next.aPlusDesktopImages = mapImages(source, patch.aPlusDesktopImages);
  if (Array.isArray(patch.aPlusMobileImages)) next.aPlusMobileImages = mapImages(source, patch.aPlusMobileImages);
  for (const field of ['aPlusDesktop', 'aPlusMobile', 'aPlusDesktopAr', 'aPlusMobileAr', 'description', 'descriptionAr', 'shortDescription', 'shortDescriptionAr', 'shortDescription2', 'shortDescription2Ar']) {
    if (patch[field] != null) next[field] = rewriteHtmlUrls(source, patch[field]);
  }
  return next;
}

async function rollbackCreated(created) {
  for (const item of created) {
    if (!ObjectId.isValid(item.productId)) continue;
    const db = await getStoreDb(item.storeId);
    await db.collection('products').deleteOne({ _id: new ObjectId(item.productId) }).catch(() => {});
  }
}

export async function createProducts(stores, patch) {
  const wanted = [...new Set((Array.isArray(stores) ? stores : []).map((storeId) => String(storeId || '').trim()).filter((storeId) => STORES[storeId]))];
  if (!wanted.length) throw new Error('Choose a store');

  const name = String(patch?.name || '').trim();
  const sku = String(patch?.sku || '').trim();
  const categorySlugs = Array.isArray(patch?.categorySlugs) ? patch.categorySlugs.map((slug) => String(slug || '').trim()).filter(Boolean) : [];
  const images = Array.isArray(patch?.images) ? patch.images.map((url) => String(url || '').trim()).filter(Boolean) : [];
  const price = money(patch?.price);
  if (!name) throw new Error('Product name is required');
  if (!sku) throw new Error('SKU is required');
  if (!categorySlugs.length) throw new Error('Choose at least one category');
  if (!(price > 0)) throw new Error('Enter a sale price');
  if (!images.length) throw new Error('Add at least one product image');

  for (const storeId of wanted) {
    const db = await getStoreDb(storeId);
    const taken = await db.collection('products').findOne({ sku }, { projection: { _id: 1 } });
    if (taken) throw new Error(`SKU ${sku} already exists on ${STORES[storeId].name}`);
    const mapped = await categoryIdsForSlugs(db, categorySlugs);
    if (!mapped.ids.length) throw new Error(`Those categories were not found on ${STORES[storeId].name}`);
  }

  const created = [];
  try {
    for (const storeId of wanted) {
      const storePatch = patchForStore(patch, storeId);
      const db = await getStoreDb(storeId);
      const storeImages = Array.isArray(storePatch.images) ? storePatch.images.map((url) => String(url || '').trim()).filter(Boolean) : [];
      const slug = await uniqueSlug(db, storePatch.slug || name);
      const mapped = await categoryIdsForSlugs(db, categorySlugs);
      const stockQuantity = Math.max(0, Number(storePatch.stockQuantity) || 0);
      const now = new Date();
      const description = String(storePatch.description || '').trim()
        || String(storePatch.shortDescription || '').trim()
        || name;
      const inserted = await db.collection('products').insertOne({
        name,
        nameAr: String(storePatch.nameAr || '').trim(),
        slug,
        brand: String(storePatch.brand || '').trim(),
        brandAr: String(storePatch.brandAr || '').trim(),
        sku,
        price,
        AED: money(storePatch.compareAt) || price,
        costPrice: money(storePatch.costPrice),
        stockQuantity,
        inStock: stockQuantity > 0,
        published: storePatch.published !== false,
        images: storeImages,
        description,
        category: mapped.category,
        categories: mapped.ids,
        storeId: await targetStoreId(db),
        soldCount: 0,
        allowReturn: storePatch.allowReturn !== false,
        allowReplacement: storePatch.allowReplacement !== false,
        imageAspectRatio: storePatch.imageAspectRatio || '1:1',
        attributes: {},
        variants: [],
        hasVariants: false,
        createdAt: now,
        updatedAt: now,
        stockUpdatedAt: now,
      });
      created.push({ storeId, productId: String(inserted.insertedId) });
      await updateProduct(storeId, String(inserted.insertedId), {
        ...storePatch,
        slug,
        images: storeImages,
        description,
        applyStoreSpecific: true,
        sourceStoreId: storeId,
      });
    }
  } catch (error) {
    await rollbackCreated(created);
    throw error;
  }

  invalidateCompareCache();
  const products = [];
  for (const item of created) {
    products.push(await getProductDetail(item.storeId, item.productId));
  }
  return {
    ok: true,
    product: products[0],
    products,
  };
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

function listingIds(row) {
  const ids = {};
  if (row?.storeId && row?.id) ids[row.storeId] = String(row.id);
  if (row?.otherStore?.id) {
    const otherId = row.storeId === 'store1920' ? 'hamody' : 'store1920';
    ids[otherId] = String(row.otherStore.id);
  }
  return ids;
}

function copyMatchedVariants(sourceVariants, targetVariants) {
  if (!Array.isArray(sourceVariants) || !Array.isArray(targetVariants) || !sourceVariants.length || !targetVariants.length) {
    return null;
  }
  const bySku = {};
  for (const variant of sourceVariants) {
    if (String(variant?.sku || '').trim()) bySku[variantIdentity(variant)] = variant;
  }
  let changed = false;
  const next = targetVariants.map((variant) => {
    const match = String(variant?.sku || '').trim() ? bySku[variantIdentity(variant)] : null;
    if (!match) return variant;
    changed = true;
    return {
      ...variant,
      price: money(match.price),
      AED: money(match.AED),
    };
  });
  return changed ? next : null;
}

export async function matchStorePrices(rows, sourceStore, { preview = false } = {}) {
  if (!STORES[sourceStore]) throw new Error('Choose Store1920 or Hamody');
  const targetStore = sourceStore === 'store1920' ? 'hamody' : 'store1920';
  const sourceDb = await getStoreDb(sourceStore);
  const targetDb = await getStoreDb(targetStore);
  const updates = [];
  const seen = new Set();

  for (const row of rows || []) {
    const ids = listingIds(row);
    const sourceId = ids[sourceStore];
    const targetId = ids[targetStore];
    if (!sourceId || !targetId || !ObjectId.isValid(sourceId) || !ObjectId.isValid(targetId)) continue;
    const key = `${targetStore}:${targetId}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const [source, target] = await Promise.all([
      sourceDb.collection('products').findOne(
        { _id: new ObjectId(sourceId) },
        { projection: { name: 1, sku: 1, price: 1, AED: 1, variants: 1 } },
      ),
      targetDb.collection('products').findOne(
        { _id: new ObjectId(targetId) },
        { projection: { name: 1, sku: 1, price: 1, AED: 1, variants: 1 } },
      ),
    ]);
    if (!source || !target) continue;
    const price = roundMoney(source.price);
    const compareAt = money(source.AED);
    if (price < 0) continue;
    const variants = copyMatchedVariants(source.variants, target.variants);
    const samePrice = roundMoney(target.price) === price && money(target.AED) === compareAt && !variants;
    if (samePrice) continue;
    updates.push({
      name: target.name || source.name || row.name || '',
      sku: target.sku || source.sku || row.sku || '',
      sourceStore,
      targetStore,
      sourceId,
      targetId,
      from: money(target.price),
      price,
      compareAt,
      variants,
    });
  }

  if (!updates.length) throw new Error('No matched products need a price change');
  if (updates.length > 5000) throw new Error('Too many products in one price match');
  if (preview) {
    return {
      ok: true,
      count: updates.length,
      sourceStore,
      targetStore,
      samples: updates.slice(0, 4).map((item) => ({
        name: item.name,
        sku: item.sku,
        from: item.from,
        price: item.price,
      })),
    };
  }

  const updated = [];
  const errors = [];
  for (const item of updates) {
    try {
      const patch = {
        price: item.price,
        AED: item.compareAt,
        updatedAt: new Date(),
      };
      if (item.variants) patch.variants = item.variants;
      const result = await targetDb.collection('products').updateOne(
        { _id: new ObjectId(item.targetId) },
        { $set: patch },
      );
      if (!result.matchedCount) throw new Error('Product not found');
      updated.push({ storeId: item.targetStore, productId: item.targetId, price: item.price });
    } catch (error) {
      errors.push({
        storeId: item.targetStore,
        productId: item.targetId,
        error: error?.message || 'Could not match price',
      });
    }
  }
  if (updated.length) invalidateCompareCache();
  return {
    ok: errors.length === 0,
    updated: updated.length,
    count: updates.length,
    sourceStore,
    targetStore,
    errors,
  };
}

function detailPairIds(item) {
  const store1920 = String(item?.store1920 || '');
  const hamody = String(item?.hamody || '');
  if (!ObjectId.isValid(store1920) || !ObjectId.isValid(hamody)) return null;
  return { store1920, hamody };
}

async function loadDetailProducts(storeId, ids) {
  const db = await getStoreDb(storeId);
  const docs = await db.collection('products')
    .find({ _id: { $in: ids.map((id) => new ObjectId(id)) } })
    .project(DETAIL_WRITE_PROJECTION)
    .toArray();
  return new Map(docs.map((doc) => [String(doc._id), doc]));
}

export async function previewProductDetails(item) {
  const ids = detailPairIds(item);
  if (!ids) throw new Error('Choose a product that is on both stores');
  const [[a, b], [catsA, catsB]] = await Promise.all([
    Promise.all([loadDetailProducts('store1920', [ids.store1920]), loadDetailProducts('hamody', [ids.hamody])]),
    Promise.all([loadCategories('store1920'), loadCategories('hamody')]),
  ]);
  const store1920 = a.get(ids.store1920);
  const hamody = b.get(ids.hamody);
  if (!store1920 || !hamody) throw new Error('Product not found');
  return {
    ok: true,
    sku: store1920.sku,
    groups: describeDetails(store1920, hamody, { store1920: catsA, hamody: catsB }),
  };
}

export async function mergeProductDetails({ items, sourceStore, groups, mode = 'replace', invalidate = true }) {
  if (!STORES[sourceStore]) throw new Error('Choose Store1920 or Hamody');
  const targetStore = sourceStore === 'store1920' ? 'hamody' : 'store1920';
  const wanted = new Set((Array.isArray(groups) ? groups : []).filter((key) => DETAIL_LABELS[key]));
  if (!wanted.size) throw new Error('Choose which details to copy');
  const pairs = (Array.isArray(items) ? items : []).map(detailPairIds).filter(Boolean);
  if (!pairs.length) throw new Error('Select products that are on both stores');
  if (pairs.length > 100) throw new Error('Merge up to 100 products at a time');
  const mergeMode = ['replace', 'keep', 'fill'].includes(mode) ? mode : 'replace';

  const [store1920, hamody, catsA, catsB] = await Promise.all([
    loadDetailProducts('store1920', pairs.map((pair) => pair.store1920)),
    loadDetailProducts('hamody', pairs.map((pair) => pair.hamody)),
    loadCategories('store1920'),
    loadCategories('hamody'),
  ]);
  const products = { store1920, hamody };
  const categories = { store1920: catsA, hamody: catsB };
  const sourceDb = await getStoreDb(sourceStore);
  const targetDb = await getStoreDb(targetStore);
  const tools = {
    html: (value) => rewriteHtmlUrls(sourceStore, value),
    images: (value) => mapImages(sourceStore, value),
  };
  const brands = new Set();
  const writes = [];
  const errors = [];
  const seen = new Set();
  let skipped = 0;

  for (const pair of pairs) {
    if (seen.has(pair[targetStore])) continue;
    seen.add(pair[targetStore]);
    const source = products[sourceStore].get(pair[sourceStore]);
    const target = products[targetStore].get(pair[targetStore]);
    const sku = String(source?.sku || target?.sku || '').trim();
    try {
      if (!source || !target) throw new Error('Product not found');
      const sourceSku = String(source.sku || '').trim();
      const targetSku = String(target.sku || '').trim();
      const sameMain = sourceSku && sourceSku === targetSku;
      const codes = new Set([targetSku, ...variantSkus(target)].filter(Boolean));
      const sameVariant = (!sourceSku || !targetSku) && [sourceSku, ...variantSkus(source)].some((code) => code && codes.has(code));
      if (!sameMain && !sameVariant) throw new Error('SKUs no longer match');
      const diff = diffDetails(products.store1920.get(pair.store1920), products.hamody.get(pair.hamody), categories)
        .filter((key) => wanted.has(key));
      const $set = detailPatch({ source, target, groups: diff, mode: mergeMode, tools });

      if ($set.brand && !brands.has($set.brand.toLowerCase())) {
        brands.add($set.brand.toLowerCase());
        await mapBrand(sourceStore, targetStore, source);
      }

      if (diff.includes('categories')) {
        const from = sourceCategories(source, categories[sourceStore]);
        const to = sourceCategories(target, categories[targetStore]);
        const allowed = mergeMode === 'replace' || (from.length && (mergeMode === 'keep' || !to.length));
        if (allowed) {
          const ids = [];
          for (const category of from) {
            let match = matchCategory(category, categories[targetStore]);
            if (!match) {
              const full = await findById(sourceDb, 'categories', category._id);
              match = await createCategoryCopy(sourceStore, targetStore, full, categories);
              categories[targetStore].set(String(match._id), match);
            }
            const id = String(match._id);
            if (!ids.includes(id)) ids.push(id);
          }
          $set.categories = ids;
          $set.category = ids[0] || '';
        }
      }

      if (!Object.keys($set).length) {
        skipped += 1;
        continue;
      }
      $set.updatedAt = new Date();
      writes.push({ updateOne: { filter: { _id: target._id }, update: { $set } } });
    } catch (error) {
      errors.push({ sku, error: error?.message || 'Could not merge details' });
    }
  }

  if (writes.length) {
    await targetDb.collection('products').bulkWrite(writes, { ordered: false });
    if (invalidate) invalidateCompareCache();
  }
  return { ok: errors.length === 0, updated: writes.length, skipped, errors, sourceStore, targetStore };
}

async function createCategoryCopy(fromStore, toStore, sourceCat, categories, depth = 0) {
  if (!sourceCat) throw new Error('Category not found');
  const sourceDb = await getStoreDb(fromStore);
  const targetDb = await getStoreDb(toStore);
  let parentId = null;
  const parentRef = sourceCat.parentId?._id || sourceCat.parentId;
  if (parentRef && depth < 10) {
    const parent = categories[fromStore].get(String(parentRef));
    if (parent) {
      let match = matchCategory(parent, categories[toStore]);
      if (!match) {
        match = await createCategoryCopy(fromStore, toStore, await findById(sourceDb, 'categories', parentRef), categories, depth + 1);
        categories[toStore].set(String(match._id), match);
      }
      parentId = String(match._id);
    }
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
  return doc;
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

export async function bulkDraftProducts(targets) {
  const list = Array.isArray(targets) ? targets : [];
  if (!list.length) throw new Error('Choose a product to draft');
  if (list.length > 25000) throw new Error('Too many products in one draft');

  const drafted = [];
  const errors = [];
  for (const target of list) {
    const storeId = String(target?.storeId || '').trim();
    const productId = String(target?.productId || '').trim();
    try {
      if (!STORES[storeId]) throw new Error('Unknown store');
      if (!ObjectId.isValid(productId)) throw new Error('Invalid product id');
      const db = await getStoreDb(storeId);
      const result = await db.collection('products').updateOne(
        { _id: new ObjectId(productId) },
        { $set: { published: false, updatedAt: new Date() } },
      );
      if (!result.matchedCount) throw new Error('Product not found');
      drafted.push({ storeId, productId });
    } catch (error) {
      errors.push({
        storeId,
        productId,
        error: error?.message || 'Could not draft product',
      });
    }
  }
  if (drafted.length) invalidateCompareCache();
  if (!drafted.length) throw new Error(errors[0]?.error || 'Could not draft product');
  return {
    ok: errors.length === 0,
    drafted: drafted.length,
    products: drafted,
    errors,
  };
}

function mergeTagList(existing, incoming) {
  return Array.from(new Set([...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]
    .map((item) => String(item || '').trim())
    .filter(Boolean)));
}

function autofillImageUrls(product) {
  const urls = (Array.isArray(product?.imageUrls) ? product.imageUrls : []).map((url) => String(url || '').trim()).filter(Boolean);
  if (urls.length) return urls;
  const image = String(product?.image || '').trim();
  return image ? [image] : [];
}

export async function applyProductAutofill(targets, options = {}) {
  const list = [];
  const seen = new Set();
  for (const target of Array.isArray(targets) ? targets : []) {
    const storeId = String(target?.storeId || '').trim();
    const productId = String(target?.productId || '').trim();
    const key = `${storeId}:${productId}`;
    if (!STORES[storeId] || !ObjectId.isValid(productId) || seen.has(key)) continue;
    seen.add(key);
    list.push({ storeId, productId });
  }
  if (!list.length) throw new Error('Choose a product to auto-fill');
  if (list.length > 2) throw new Error('Auto-fill one product at a time');

  const source = await getProductDetail(list[0].storeId, list[0].productId);
  if (!source) throw new Error('Product not found');
  const imageUrls = autofillImageUrls(source);
  if (!imageUrls.length) throw new Error('This product has no image for AI auto-fill');

  const sourceOptions = await getProductFormOptions(source.storeId);
  const autofill = await autofillFromImage({
    imageUrls,
    additionalContext: options.additionalContext || '',
    includeArabic: true,
    categoryNames: (sourceOptions.categoryOptions || []).map((item) => item.name),
  });
  if (!autofill.name) throw new Error('AI did not return a product name');

  const updated = [];
  for (const target of list) {
    const detail = target.storeId === source.storeId && target.productId === source.id
      ? source
      : await getProductDetail(target.storeId, target.productId);
    if (!detail) throw new Error('Product not found');
    const formOptions = target.storeId === source.storeId
      ? sourceOptions
      : await getProductFormOptions(target.storeId);
    const categorySlugs = matchCategorySlugs(autofill.suggestedCategories, formOptions.categoryOptions);
    const patch = {
      name: autofill.name,
      nameAr: autofill.nameAr || detail.nameAr,
      brand: autofill.brand || detail.brand,
      brandAr: autofill.brandAr || detail.brandAr,
      shortDescription: autofill.shortDescription || detail.shortDescription,
      shortDescriptionAr: autofill.shortDescriptionAr || detail.shortDescriptionAr,
      shortDescription2: autofill.shortDescription2 || detail.shortDescription2,
      shortDescription2Ar: autofill.shortDescription2Ar || detail.shortDescription2Ar,
      description: autofill.description || detail.description,
      descriptionAr: autofill.descriptionAr || detail.descriptionAr,
      seoTitle: autofill.seoTitle || detail.seoTitle,
      seoH1: autofill.name || detail.seoH1,
      seoH1Ar: autofill.nameAr || detail.seoH1Ar,
      seoDescription: autofill.seoDescription || detail.seoDescription,
      seoKeywords: mergeTagList(detail.seoKeywords, autofill.seoKeywords),
      tags: mergeTagList(detail.tags, autofill.tags),
      badges: mergeTagList(detail.badges, autofill.badges),
      deliveredBy: autofill.deliveredBy || detail.deliveredBy,
      soldBy: autofill.soldBy || detail.soldBy,
      paymentInfo: autofill.paymentInfo || detail.paymentInfo,
      specTableEnabled: autofill.specTableEnabled || detail.specTableEnabled,
      specTableTitle: autofill.specTableTitle || detail.specTableTitle,
      specTableTitleAr: autofill.specTableTitleAr || detail.specTableTitleAr,
      specTableColumns: autofill.specTableColumns,
      specTableColumnsAr: autofill.specTableColumnsAr,
      specTableRows: autofill.specTableRows.length ? autofill.specTableRows : detail.specTableRows,
      specTableRowsAr: autofill.specTableRowsAr.length ? autofill.specTableRowsAr : detail.specTableRowsAr,
    };
    if (categorySlugs.length) patch.categorySlugs = categorySlugs;
    await updateProduct(target.storeId, target.productId, patch);
    updated.push({
      storeId: target.storeId,
      productId: target.productId,
      name: autofill.name,
      sku: detail.sku || '',
    });
  }

  return {
    ok: true,
    updated: updated.length,
    name: autofill.name,
    provider: autofill.provider,
    products: updated,
  };
}
