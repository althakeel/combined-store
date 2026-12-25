import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { invalidateCompareCache } from '@/lib/compareCache';

const MOVE_COLLECTION = 'crossstorestockmoves';
const STATE_COLLECTION = 'crossstorestockstate';
const SYNC_FROM = new Date('2026-12-25T00:00:00.000Z');

let running = null;

function otherStore(storeId) {
  return storeId === 'store1920' ? 'hamody' : 'store1920';
}

function inventoryUnits(item = {}) {
  const raw = Number(item.quantity);
  const quantity = Number.isFinite(raw) && raw > 0 ? raw : 0;
  const bundleUnits = Number(item.bundleUnits || item.variantOptions?.bundleQty) || 0;
  if (!quantity) return 0;
  if (bundleUnits <= 1) return quantity;
  if (quantity === bundleUnits) return bundleUnits;
  if (quantity > bundleUnits && quantity % bundleUnits === 0) return quantity;
  return bundleUnits * quantity;
}

function productIdOf(item) {
  const value = item?.productId?._id || item?.productId;
  return value ? String(value) : '';
}

function orderReleased(order) {
  if (!order) return true;
  if (order.deletedAt) return true;
  if (String(order.status || '').toUpperCase() === 'CANCELLED') return true;
  return !order.fulfillmentStockReservedAt;
}

async function loadStoreProduct(storeDb, item) {
  const id = productIdOf(item);
  if (id && ObjectId.isValid(id)) {
    const product = await storeDb.collection('products').findOne(
      { _id: new ObjectId(id) },
      { projection: { sku: 1, advertisementEnabled: 1 } },
    );
    if (product) return product;
  }
  const sku = String(item?.sku || '').trim();
  if (!sku) return null;
  return storeDb.collection('products').findOne(
    { sku },
    { projection: { sku: 1, advertisementEnabled: 1 } },
  );
}

async function adjustStock(db, productId, units) {
  const product = await db.collection('products').findOne({ _id: productId });
  if (!product) return null;
  const current = Number(product.stockQuantity || 0);
  const next = Math.max(0, current + units);
  const sku = String(product.sku || '').trim();
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const variantIndex = variants.findIndex((variant) => String(variant?.sku || '').trim() === sku);
  const update = {
    $set: {
      stockQuantity: next,
      inStock: next > 0,
      stockUpdatedAt: new Date(),
      updatedAt: new Date(),
    },
  };
  if (variantIndex >= 0) {
    const variantStock = Math.max(0, Number(variants[variantIndex].stock ?? variants[variantIndex].stockQuantity ?? 0) + units);
    update.$set[`variants.${variantIndex}.stock`] = variantStock;
    update.$set[`variants.${variantIndex}.stockQuantity`] = variantStock;
  }
  await db.collection('products').updateOne({ _id: product._id }, update);
  return next;
}

async function setStock(db, product, stockQuantity) {
  const next = Math.max(0, Number(stockQuantity) || 0);
  const sku = String(product.sku || '').trim();
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const variantIndex = variants.findIndex((variant) => String(variant?.sku || '').trim() === sku);
  const update = {
    $set: {
      stockQuantity: next,
      inStock: next > 0,
      stockUpdatedAt: new Date(),
      updatedAt: new Date(),
    },
  };
  if (variantIndex >= 0) {
    update.$set[`variants.${variantIndex}.stock`] = next;
    update.$set[`variants.${variantIndex}.stockQuantity`] = next;
  }
  await db.collection('products').updateOne({ _id: product._id }, update);
  return next;
}

async function applyMove(targetDb, move, direction) {
  const moves = targetDb.collection(MOVE_COLLECTION);
  const existing = await moves.findOne({ _id: move.id });
  if (direction < 0 && existing?.status === 'applied') return false;
  if (direction > 0 && existing?.status !== 'applied') return false;
  if (direction > 0 && existing?.reversedAt) return false;

  if (direction < 0 && !existing) {
    try {
      await moves.insertOne({
        _id: move.id,
        orderId: move.orderId,
        sourceStore: move.sourceStore,
        sku: move.sku,
        units: move.units,
        status: 'pending',
        createdAt: new Date(),
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const again = await moves.findOne({ _id: move.id });
      if (again?.status === 'applied' || again?.status === 'skipped' || again?.status === 'reversed') return false;
    }
  }

  const product = await targetDb.collection('products').findOne({ sku: move.sku });
  if (!product || product.advertisementEnabled === true) {
    await moves.updateOne(
      { _id: move.id },
      { $set: { status: 'skipped', reason: product ? 'advertisement' : 'missing', updatedAt: new Date() } },
      { upsert: true },
    );
    return false;
  }

  await adjustStock(targetDb, product._id, direction < 0 ? -move.units : move.units);
  await moves.updateOne(
    { _id: move.id },
    {
      $set: direction < 0
        ? { status: 'applied', appliedAt: new Date(), targetProductId: String(product._id) }
        : { status: 'reversed', reversedAt: new Date() },
    },
  );
  return true;
}

async function syncOrdersFromStore(sourceStore) {
  const targetStore = otherStore(sourceStore);
  const sourceDb = await getStoreDb(sourceStore);
  const targetDb = await getStoreDb(targetStore);
  const moves = targetDb.collection(MOVE_COLLECTION);

  const reservedOrders = await sourceDb.collection('orders').find({
    fulfillmentStockReservedAt: { $gte: SYNC_FROM },
  }).project({
    status: 1,
    deletedAt: 1,
    fulfillmentStockReservedAt: 1,
    orderItems: 1,
  }).toArray();

  const appliedMoves = await moves.find({
    status: 'applied',
    $or: [{ sourceStore }, { sourceStore: { $exists: false }, _id: { $regex: `^${sourceStore}:` } }],
  }).project({ orderId: 1 }).toArray();

  const orderIds = new Set(reservedOrders.map((order) => String(order._id)));
  for (const move of appliedMoves) {
    if (move.orderId) orderIds.add(String(move.orderId));
  }

  const orders = [];
  for (const orderId of orderIds) {
    if (!ObjectId.isValid(orderId)) continue;
    const order = reservedOrders.find((item) => String(item._id) === orderId)
      || await sourceDb.collection('orders').findOne(
        { _id: new ObjectId(orderId) },
        { projection: { status: 1, deletedAt: 1, fulfillmentStockReservedAt: 1, orderItems: 1 } },
      );
    if (order) orders.push(order);
  }

  let changed = 0;
  for (const order of orders) {
    const latest = await sourceDb.collection('orders').findOne(
      { _id: order._id },
      { projection: { status: 1, deletedAt: 1, fulfillmentStockReservedAt: 1, orderItems: 1 } },
    );
    if (!latest) continue;
    const released = orderReleased(latest);
    const reservedAt = new Date(latest.fulfillmentStockReservedAt || 0);
    const items = Array.isArray(latest.orderItems) ? latest.orderItems : [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const units = inventoryUnits(item);
      const source = await loadStoreProduct(sourceDb, item);
      const sku = String(item?.sku || source?.sku || '').trim();
      if (!sku || !units) continue;
      if (source?.advertisementEnabled === true) continue;

      const target = await targetDb.collection('products').findOne(
        { sku },
        { projection: { createdAt: 1, advertisementEnabled: 1 } },
      );
      if (!target || target.advertisementEnabled === true) continue;
      if (!released && target.createdAt && reservedAt && reservedAt <= new Date(target.createdAt)) continue;

      const move = {
        id: `${sourceStore}:${String(latest._id)}:${index}:${sku}`,
        orderId: String(latest._id),
        sourceStore,
        sku,
        units,
      };
      const didChange = await applyMove(targetDb, move, released ? 1 : -1);
      if (didChange) changed += 1;
    }
  }

  return changed;
}

async function syncManualStock() {
  const storeDb = await getStoreDb('store1920');
  const hamodyDb = await getStoreDb('hamody');
  const state = hamodyDb.collection(STATE_COLLECTION);
  const meta = await state.findOne({ _id: '__meta__' });
  const since = meta?.updatedAt ? new Date(new Date(meta.updatedAt).getTime() - 15000) : null;
  const recentFilter = since
    ? {
      sku: { $type: 'string', $ne: '' },
      $or: [{ updatedAt: { $gte: since } }, { stockUpdatedAt: { $gte: since } }],
    }
    : { sku: { $type: 'string', $ne: '' } };
  const projection = { sku: 1, stockQuantity: 1, advertisementEnabled: 1, variants: 1 };
  const [recentStore, recentHamody] = await Promise.all([
    storeDb.collection('products').find(recentFilter).project(projection).toArray(),
    hamodyDb.collection('products').find(recentFilter).project(projection).toArray(),
  ]);
  const skus = [...new Set([...recentStore, ...recentHamody].map((product) => String(product.sku || '').trim()).filter(Boolean))];
  const [storeProducts, hamodyProducts, previousRows] = await Promise.all([
    skus.length
      ? storeDb.collection('products').find({ sku: { $in: skus } }).project(projection).toArray()
      : [],
    skus.length
      ? hamodyDb.collection('products').find({ sku: { $in: skus } }).project(projection).toArray()
      : [],
    skus.length ? state.find({ _id: { $in: skus } }).toArray() : [],
  ]);
  const hamodyBySku = new Map(hamodyProducts.map((product) => [String(product.sku || '').trim(), product]));
  const previousBySku = new Map(previousRows.map((row) => [String(row._id), row]));

  let changed = 0;
  const missingStates = [];
  for (const storeProduct of storeProducts) {
    const sku = String(storeProduct.sku || '').trim();
    if (!sku) continue;
    const hamodyProduct = hamodyBySku.get(sku);
    if (!hamodyProduct) continue;
    if (storeProduct.advertisementEnabled === true || hamodyProduct.advertisementEnabled === true) continue;

    const storeStock = Math.max(0, Number(storeProduct.stockQuantity) || 0);
    const hamodyStock = Math.max(0, Number(hamodyProduct.stockQuantity) || 0);
    const previous = previousBySku.get(sku);
    if (!previous) {
      missingStates.push({
        updateOne: {
          filter: { _id: sku },
          update: { $set: { store1920: storeStock, hamody: hamodyStock, updatedAt: new Date() } },
          upsert: true,
        },
      });
      continue;
    }

    const storeDelta = storeStock - Number(previous.store1920 || 0);
    const hamodyDelta = hamodyStock - Number(previous.hamody || 0);
    let nextStore = storeStock;
    let nextHamody = hamodyStock;

    if (storeDelta !== hamodyDelta) {
      if (storeDelta !== 0 && hamodyDelta === 0) {
        nextHamody = await setStock(hamodyDb, hamodyProduct, storeStock);
        changed += 1;
      } else if (hamodyDelta !== 0 && storeDelta === 0) {
        nextStore = await setStock(storeDb, storeProduct, hamodyStock);
        changed += 1;
      } else if (storeDelta !== 0 && hamodyDelta !== 0) {
        const shared = Math.max(0, Number(previous.store1920 || 0) + storeDelta + hamodyDelta);
        nextStore = await setStock(storeDb, storeProduct, shared);
        nextHamody = await setStock(hamodyDb, hamodyProduct, shared);
        changed += 1;
      }
    }

    if (nextStore !== Number(previous.store1920 || 0) || nextHamody !== Number(previous.hamody || 0)) {
      missingStates.push({
        updateOne: {
          filter: { _id: sku },
          update: { $set: { store1920: nextStore, hamody: nextHamody, updatedAt: new Date() } },
          upsert: true,
        },
      });
    }
  }
  if (missingStates.length) await state.bulkWrite(missingStates, { ordered: false });
  await state.updateOne(
    { _id: '__meta__' },
    { $set: { updatedAt: new Date() } },
    { upsert: true },
  );
  return changed;
}

export async function mirrorStockToOtherStore(storeId, productId) {
  if (!ObjectId.isValid(productId)) return;
  const sourceDb = await getStoreDb(storeId);
  const source = await sourceDb.collection('products').findOne(
    { _id: new ObjectId(productId) },
    { projection: { sku: 1, stockQuantity: 1, advertisementEnabled: 1 } },
  );
  const sku = String(source?.sku || '').trim();
  if (!source || !sku || source.advertisementEnabled === true) return;

  const targetStore = otherStore(storeId);
  const targetDb = await getStoreDb(targetStore);
  const target = await targetDb.collection('products').findOne(
    { sku },
    { projection: { sku: 1, stockQuantity: 1, advertisementEnabled: 1, variants: 1 } },
  );
  if (!target || target.advertisementEnabled === true) return;

  const stock = Math.max(0, Number(source.stockQuantity) || 0);
  if (Number(target.stockQuantity || 0) !== stock) {
    await setStock(targetDb, target, stock);
  }

  const hamodyDb = await getStoreDb('hamody');
  await hamodyDb.collection(STATE_COLLECTION).updateOne(
    { _id: sku },
    {
      $set: {
        store1920: stock,
        hamody: stock,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
  invalidateCompareCache();
}

export async function syncSharedStock() {
  if (running) return running;
  running = runSync().finally(() => {
    running = null;
  });
  return running;
}

export async function syncStore1920OrdersToHamody() {
  return syncSharedStock();
}

async function runSync() {
  const fromStore1920 = await syncOrdersFromStore('store1920');
  const fromHamody = await syncOrdersFromStore('hamody');
  const manual = await syncManualStock();
  const changed = fromStore1920 + fromHamody + manual;
  if (changed) invalidateCompareCache();
  return { changed, fromStore1920, fromHamody, manual };
}
