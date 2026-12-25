import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { invalidateCompareCache } from '@/lib/compareCache';
import { applySalePrice, normalizePriceRule } from '@/lib/priceRule';
import { normalizeCopyOptions } from '@/lib/copyOptions';
import { resolveAPlusImageList } from '@/lib/aPlusContent';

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
  const options = await db.collection('categories').find({}).project({ name: 1, nameAr: 1, slug: 1 }).toArray();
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
    hasBulkPricing: Boolean(product.hasBulkPricing && Array.isArray(product.bulkPricing) && product.bulkPricing.length),
    bulkPricing: Array.isArray(product.bulkPricing) ? product.bulkPricing.map((row) => ({
      qty: Number(row.qty || row.quantity || 0),
      price: money(row.price || row.salePrice),
      AED: money(row.AED || row.regularPrice),
      label: row.label || row.title || '',
      tag: row.tag || '',
    })) : [],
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

function mergeVariants(current, incoming) {
  const existing = Array.isArray(current) ? current : [];
  return incoming.map((variant, index) => {
    const sku = String(variant?.sku || '').trim();
    const match = existing.find((item) => sku && String(item?.sku || '').trim() === sku) || existing[index] || {};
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
  if (storeSpecific && Array.isArray(patch.images)) update.images = patch.images.map((url) => String(url || '').trim()).filter(Boolean);
  if (storeSpecific && Array.isArray(patch.aPlusDesktopImages)) {
    update.aPlusDesktopImages = patch.aPlusDesktopImages.map((url) => String(url || '').trim()).filter(Boolean);
  }
  if (storeSpecific && Array.isArray(patch.aPlusMobileImages)) {
    update.aPlusMobileImages = patch.aPlusMobileImages.map((url) => String(url || '').trim()).filter(Boolean);
  }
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
