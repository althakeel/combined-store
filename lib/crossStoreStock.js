import { getStoreDb } from '@/lib/mongo';
import { invalidateCompareCache } from '@/lib/compareCache';

const MOVE_COLLECTION = 'crossstorestockmoves';
const SYNC_FROM = new Date('2026-12-25T00:00:00.000Z');

let running = null;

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

async function loadStoreProduct(storeDb, item) {
  const id = productIdOf(item);
  if (id) {
    const { ObjectId } = await import('mongodb');
    if (ObjectId.isValid(id)) {
      const product = await storeDb.collection('products').findOne(
        { _id: new ObjectId(id) },
        { projection: { sku: 1, advertisementEnabled: 1 } },
      );
      if (product) return product;
    }
  }
  const sku = String(item?.sku || '').trim();
  if (!sku) return null;
  return storeDb.collection('products').findOne(
    { sku },
    { projection: { sku: 1, advertisementEnabled: 1 } },
  );
}

async function adjustHamodyStock(hamodyDb, product, units) {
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
  }
  await hamodyDb.collection('products').updateOne({ _id: product._id }, update);
  return next;
}

async function applyMove(hamodyDb, move, direction) {
  const moves = hamodyDb.collection(MOVE_COLLECTION);
  const existing = await moves.findOne({ _id: move.id });
  if (direction < 0 && existing?.status === 'applied') return false;
  if (direction > 0 && existing?.status !== 'applied') return false;
  if (direction > 0 && existing?.reversedAt) return false;

  if (direction < 0 && !existing) {
    try {
      await moves.insertOne({
        _id: move.id,
        orderId: move.orderId,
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

  const product = await hamodyDb.collection('products').findOne({ sku: move.sku });
  if (!product || product.advertisementEnabled === true) {
    await moves.updateOne(
      { _id: move.id },
      { $set: { status: 'skipped', reason: product ? 'advertisement' : 'missing', updatedAt: new Date() } },
      { upsert: true },
    );
    return false;
  }

  await adjustHamodyStock(hamodyDb, product, direction < 0 ? -move.units : move.units);
  await moves.updateOne(
    { _id: move.id },
    {
      $set: direction < 0
        ? { status: 'applied', appliedAt: new Date(), hamodyProductId: String(product._id) }
        : { status: 'reversed', reversedAt: new Date() },
    },
  );
  return true;
}

export async function syncStore1920OrdersToHamody() {
  if (running) return running;
  running = runSync().finally(() => {
    running = null;
  });
  return running;
}

async function runSync() {
  const storeDb = await getStoreDb('store1920');
  const hamodyDb = await getStoreDb('hamody');
  const orders = await storeDb.collection('orders').find({
    fulfillmentStockReservedAt: { $gte: SYNC_FROM },
  }).project({
    status: 1,
    deletedAt: 1,
    fulfillmentStockReservedAt: 1,
    orderItems: 1,
  }).toArray();

  let changed = 0;
  for (const order of orders) {
    const cancelled = Boolean(order.deletedAt) || String(order.status || '').toUpperCase() === 'CANCELLED';
    const reservedAt = new Date(order.fulfillmentStockReservedAt || 0);
    const items = Array.isArray(order.orderItems) ? order.orderItems : [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const units = inventoryUnits(item);
      const source = await loadStoreProduct(storeDb, item);
      const sku = String(item?.sku || source?.sku || '').trim();
      if (!sku || !units) continue;
      if (source?.advertisementEnabled === true) continue;

      const hamody = await hamodyDb.collection('products').findOne(
        { sku },
        { projection: { createdAt: 1, advertisementEnabled: 1 } },
      );
      if (!hamody || hamody.advertisementEnabled === true) continue;
      if (hamody.createdAt && reservedAt <= new Date(hamody.createdAt)) continue;

      const move = {
        id: `store1920:${String(order._id)}:${index}:${sku}`,
        orderId: String(order._id),
        sku,
        units,
      };
      const didChange = await applyMove(hamodyDb, move, cancelled ? 1 : -1);
      if (didChange) changed += 1;
    }
  }

  if (changed) invalidateCompareCache();
  return { changed, orders: orders.length };
}
