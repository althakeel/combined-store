import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES } from '@/lib/stores';
import { mirrorStockToOtherStore } from '@/lib/crossStoreStock';
import { absoluteHttpsUrl } from '@/lib/warehouseSerialize';
import { dubaiDayEnd, dubaiDayStart, dubaiTodayKey } from '@/lib/warehouseLookup';

function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function variantLabel(variant, index) {
  return [variant?.options?.color, variant?.options?.size, variant?.options?.bundleQty ? `Qty ${variant.options.bundleQty}` : '']
    .filter(Boolean)
    .join(' / ') || `Variant ${index + 1}`;
}

export function formatInventoryRow(storeId, product = {}) {
  const variantStocks = product?.hasVariants && Array.isArray(product.variants)
    ? product.variants.map((variant, index) => ({
      index,
      label: variantLabel(variant, index),
      stock: Number(variant?.stock ?? 0),
    }))
    : [];
  const currentStock = product?.hasVariants && Array.isArray(product.variants) && product.variants.length
    ? product.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant?.stock ?? 0)), 0)
    : Math.max(0, Number(product?.stockQuantity ?? 0));
  const images = Array.isArray(product?.images) ? product.images : [];
  const image = absoluteHttpsUrl(storeId, images.find(Boolean) || product?.image || '');
  return {
    _id: String(product._id),
    name: product.name || '',
    sku: product.sku || '',
    hasVariants: Boolean(product.hasVariants),
    stockQuantity: Number(product.stockQuantity ?? 0),
    currentStock,
    inStock: Boolean(product.inStock) || currentStock > 0,
    variantStocks,
    stockUpdatedAt: product.stockUpdatedAt || product.updatedAt || null,
    image: image || null,
  };
}

function getCurrentStock(product = {}) {
  if (product?.hasVariants && Array.isArray(product.variants) && product.variants.length) {
    return product.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant?.stock ?? 0)), 0);
  }
  return Math.max(0, Number(product?.stockQuantity ?? 0));
}

export async function searchWarehouseInventory({ storeId, mongoStoreId, q = '', limit = 12, exactFirst = true }) {
  const search = String(q || '').trim();
  if (!search) return [];
  const db = await getStoreDb(storeId);
  const products = db.collection('products');
  const storeFilter = { storeId: String(mongoStoreId) };
  const cap = Math.min(12, Math.max(1, Number(limit) || 12));

  if (exactFirst) {
    const exact = await products.find({
      ...storeFilter,
      $or: [
        { sku: { $regex: `^${escapeRegex(search)}$`, $options: 'i' } },
        { 'variants.sku': { $regex: `^${escapeRegex(search)}$`, $options: 'i' } },
      ],
    }).project({ name: 1, sku: 1, images: 1, image: 1, hasVariants: 1, variants: 1, inStock: 1, stockQuantity: 1, stockUpdatedAt: 1, updatedAt: 1 })
      .limit(cap)
      .toArray();
    if (exact.length) return exact.map((product) => formatInventoryRow(storeId, product));
  }

  const rows = await products.find({
    ...storeFilter,
    $or: [
      { name: { $regex: escapeRegex(search), $options: 'i' } },
      { sku: { $regex: escapeRegex(search), $options: 'i' } },
      { 'variants.sku': { $regex: escapeRegex(search), $options: 'i' } },
    ],
  }).project({ name: 1, sku: 1, images: 1, image: 1, hasVariants: 1, variants: 1, inStock: 1, stockQuantity: 1, stockUpdatedAt: 1, updatedAt: 1 })
    .sort({ name: 1 })
    .limit(cap)
    .toArray();
  return rows.map((product) => formatInventoryRow(storeId, product));
}

export async function listStoreInventory({
  storeId,
  mongoStoreId,
  q = '',
  productId = '',
  suggest = false,
  todayOnly = false,
  fromDate = '',
  toDate = '',
  historyOnly = true,
  page = 1,
  limit = 25,
}) {
  if (suggest) {
    const search = String(q || '').trim();
    if (search.length < 2) return { suggestions: [] };
    const suggestions = await searchWarehouseInventory({
      storeId,
      mongoStoreId,
      q: search,
      limit: Math.min(12, Math.max(1, Number(limit) || 8)),
      exactFirst: false,
    });
    return { suggestions };
  }

  const query = { storeId: String(mongoStoreId) };
  if (productId && ObjectId.isValid(productId)) query._id = new ObjectId(productId);
  else if (String(q || '').trim()) {
    const search = escapeRegex(String(q).trim());
    query.$or = [
      { name: { $regex: search, $options: 'i' } },
      { sku: { $regex: search, $options: 'i' } },
      { 'variants.sku': { $regex: search, $options: 'i' } },
    ];
  }

  const dateFilter = {};
  if (todayOnly) {
    const key = dubaiTodayKey();
    dateFilter.$gte = dubaiDayStart(key);
    dateFilter.$lte = dubaiDayEnd(key);
  } else {
    if (fromDate) {
      const from = dubaiDayStart(fromDate) || new Date(fromDate);
      if (!Number.isNaN(from.getTime())) dateFilter.$gte = from;
    }
    if (toDate) {
      const to = dubaiDayEnd(toDate) || new Date(toDate);
      if (!Number.isNaN(to.getTime())) dateFilter.$lte = to;
    }
  }
  if (Object.keys(dateFilter).length) query.stockUpdatedAt = dateFilter;
  else if (historyOnly && !productId) query.stockUpdatedAt = { $exists: true, $ne: null };

  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 25));
  const db = await getStoreDb(storeId);
  const products = db.collection('products');
  const todayKey = dubaiTodayKey();
  const [rows, total, todayCount] = await Promise.all([
    products.find(query)
      .project({ name: 1, sku: 1, images: 1, image: 1, hasVariants: 1, variants: 1, inStock: 1, stockQuantity: 1, stockUpdatedAt: 1, updatedAt: 1 })
      .sort({ stockUpdatedAt: -1, updatedAt: -1 })
      .skip((pageNum - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    products.countDocuments(query),
    products.countDocuments({
      storeId: String(mongoStoreId),
      stockUpdatedAt: { $gte: dubaiDayStart(todayKey), $lte: dubaiDayEnd(todayKey) },
    }),
  ]);

  return {
    items: rows.map((product) => formatInventoryRow(storeId, product)),
    pagination: {
      page: pageNum,
      limit: pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
    todayUpdatedCount: todayCount,
  };
}

export async function addInventoryStock({
  storeId,
  mongoStoreId,
  body = {},
  actor = {},
  source = 'inventory_page',
}) {
  const productId = String(body?.productId || '').trim();
  if (!productId || !ObjectId.isValid(productId)) return { ok: false, status: 400, error: 'Product ID is required' };

  const db = await getStoreDb(storeId);
  const products = db.collection('products');
  const product = await products.findOne({ _id: new ObjectId(productId), storeId: String(mongoStoreId) });
  if (!product) return { ok: false, status: 404, error: 'Product not found' };

  const previousStock = getCurrentStock(product);
  const variantUpdates = Array.isArray(body?.variants) ? body.variants : null;
  const stockToAddProvided = body?.stockToAdd !== undefined && body?.stockToAdd !== null && body?.stockToAdd !== '';
  const now = new Date();
  let addedTotal = 0;

  if (product.hasVariants && Array.isArray(product.variants) && product.variants.length) {
    if (variantUpdates?.length) {
      let any = false;
      for (const entry of variantUpdates) {
        const index = Number(entry?.index);
        const stockToAdd = Number(entry?.stockToAdd ?? entry?.stock ?? 0);
        if (!Number.isInteger(index) || index < 0 || index >= product.variants.length) continue;
        if (!Number.isFinite(stockToAdd) || stockToAdd <= 0) continue;
        product.variants[index].stock = Math.max(0, Number(product.variants[index]?.stock ?? 0)) + stockToAdd;
        addedTotal += stockToAdd;
        any = true;
      }
      if (!any) return { ok: false, status: 400, error: 'Enter a quantity greater than 0 to add to stock.' };
      product.stockQuantity = product.variants.reduce((sum, variant) => sum + Math.max(0, Number(variant?.stock ?? 0)), 0);
      product.inStock = product.variants.some((variant) => Number(variant?.stock ?? 0) > 0);
    } else if (stockToAddProvided) {
      return { ok: false, status: 400, error: 'This product uses variants. Add stock per variant instead.' };
    } else {
      return { ok: false, status: 400, error: 'Enter stock to add for at least one variant.' };
    }
  } else if (stockToAddProvided) {
    const stockToAdd = Number(body.stockToAdd);
    if (!Number.isFinite(stockToAdd) || stockToAdd <= 0) {
      return { ok: false, status: 400, error: 'Enter a quantity greater than 0 to add to stock.' };
    }
    product.stockQuantity = Math.max(0, Number(product.stockQuantity ?? 0)) + stockToAdd;
    product.inStock = product.stockQuantity > 0;
    addedTotal = stockToAdd;
  } else if (variantUpdates?.length) {
    return { ok: false, status: 400, error: 'This product has no variants to update.' };
  } else {
    return { ok: false, status: 400, error: 'Enter stock quantity to add.' };
  }

  await products.updateOne(
    { _id: product._id },
    {
      $set: {
        variants: product.variants,
        stockQuantity: product.stockQuantity,
        inStock: product.inStock,
        stockUpdatedAt: now,
        updatedAt: now,
      },
    },
  );

  const newStock = getCurrentStock(product);
  await db.collection('inventoryhistories').insertOne({
    storeId: String(mongoStoreId),
    storeName: STORES[storeId].name,
    productId: String(product._id),
    productName: product.name || '',
    sku: product.sku || '',
    actorUserId: actor.uid || '',
    actorEmail: actor.email || '',
    actorName: actor.name || '',
    actorRole: actor.role || 'unknown',
    action: 'add_stock',
    quantityDelta: addedTotal,
    previousStock,
    newStock,
    source,
    details: product.hasVariants
      ? `Added stock to ${(variantUpdates || []).filter((entry) => Number(entry?.stockToAdd ?? entry?.stock ?? 0) > 0).length} variant(s)`
      : '',
    metadata: product.hasVariants ? { variants: variantUpdates } : {},
    createdAt: now,
  });

  await mirrorStockToOtherStore(storeId, String(product._id)).catch(() => {});

  return {
    ok: true,
    product: formatInventoryRow(storeId, product),
    message: `Added ${addedTotal} to stock successfully.`,
  };
}

function historyQuery({ mongoStoreId, productId = '', q = '', fromDate = '', toDate = '', todayOnly = false }) {
  const query = { storeId: String(mongoStoreId) };
  if (productId) query.productId = String(productId);
  const search = String(q || '').trim();
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ productName: rx }, { sku: rx }, { actorName: rx }, { actorEmail: rx }, { details: rx }];
  }
  if (todayOnly) {
    const key = dubaiTodayKey();
    query.createdAt = { $gte: dubaiDayStart(key), $lte: dubaiDayEnd(key) };
  } else if (fromDate || toDate) {
    query.createdAt = {};
    if (fromDate) query.createdAt.$gte = dubaiDayStart(fromDate) || new Date(fromDate);
    if (toDate) query.createdAt.$lte = dubaiDayEnd(toDate) || new Date(toDate);
  }
  return query;
}

function formatHistoryRow(row = {}) {
  return {
    _id: String(row._id),
    storeId: String(row.storeId || ''),
    storeName: row.storeName || '',
    productId: String(row.productId || ''),
    productName: row.productName || '',
    sku: row.sku || '',
    actorUserId: row.actorUserId || '',
    actorEmail: row.actorEmail || '',
    actorName: row.actorName || '',
    actorRole: row.actorRole || 'unknown',
    action: row.action || '',
    actionLabel: row.action === 'add_stock' ? `Added ${Number(row.quantityDelta || 0)} unit(s)` : (row.action || ''),
    quantityDelta: Number(row.quantityDelta || 0),
    previousStock: Number(row.previousStock || 0),
    newStock: Number(row.newStock || 0),
    source: row.source || '',
    details: row.details || '',
    metadata: row.metadata || {},
    createdAt: row.createdAt || null,
  };
}

export async function listInventoryHistory({ storeId, mongoStoreId, page = 1, limit = 50, todayOnly = false, fromDate = '', toDate = '', q = '', productId = '' }) {
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(limit) || 50));
  const query = historyQuery({ mongoStoreId, productId, q, fromDate, toDate, todayOnly });
  const db = await getStoreDb(storeId);
  const history = db.collection('inventoryhistories');
  const todayKey = dubaiTodayKey();
  const [rows, total, todayCount] = await Promise.all([
    history.find(query).sort({ createdAt: -1 }).skip((pageNum - 1) * pageSize).limit(pageSize).toArray(),
    history.countDocuments(query),
    history.countDocuments({
      storeId: String(mongoStoreId),
      createdAt: { $gte: dubaiDayStart(todayKey), $lte: dubaiDayEnd(todayKey) },
    }),
  ]);
  return {
    items: rows.map(formatHistoryRow),
    pagination: {
      page: pageNum,
      limit: pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
    todayCount,
  };
}

export async function exportInventoryHistory(args) {
  const result = await listInventoryHistory({ ...args, page: 1, limit: 5000 });
  const header = ['createdAt', 'productName', 'sku', 'action', 'quantityDelta', 'previousStock', 'newStock', 'actorName', 'actorEmail', 'details'];
  const lines = [header.join(',')];
  for (const row of result.items) {
    lines.push(header.map((key) => `"${String(row[key] ?? '').replace(/"/g, '""')}"`).join(','));
  }
  return lines.join('\n');
}
