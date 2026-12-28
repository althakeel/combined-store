import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { invalidateCompareCache } from '@/lib/compareCache';

const MOVE_COLLECTION = 'crossstorestockmoves';
const STATE_COLLECTION = 'crossstorestockstate';
const SYNC_FROM = new Date('2026-12-25T00:00:00.000Z');
const FULL_SCAN_MS = 5 * 60 * 1000;
const LEASE_MS = 60 * 1000;

const runtime = globalThis.__stockSync || (globalThis.__stockSync = {
  running: null,
  listeners: new Set(),
  lastProgress: null,
  touched: { store1920: new Set(), hamody: new Set() },
  lastFull: 0,
  status: { watching: false, live: false, lastRunAt: null, changedAt: null, version: 0, error: '' },
});

const META_KEYS = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle']);
const PACK_LABEL_TITLE = /^(buy\s*)?\d+$|^(bundle(\s+of)?|qty)\s*\d+$/i;
const PACK_LABEL_SUFFIX = /\s*[·|/\-–—]\s*(bundle(\s+of)?\s*\d+|buy\s*\d+|qty\s*\d+)\s*$/i;
const PACK_LABEL_TRAILING = /\s+(bundle(\s+of)?\s*\d+|buy\s*\d+|qty\s*\d+)\s*$/i;

const PRODUCT_PROJECTION = {
  sku: 1, name: 1, slug: 1, published: 1, stockQuantity: 1, inStock: 1, advertisementEnabled: 1, hasVariants: 1,
  'variants.sku': 1, 'variants.stock': 1, 'variants.stockQuantity': 1, 'variants.quantity': 1,
  'variants.inventory': 1, 'variants.qty': 1, 'variants.options': 1,
};

const text = (value) => String(value ?? '').trim();
const qty = (value) => Math.max(0, Number(value) || 0);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function report(step, done = 0, total = 0) {
  runtime.lastProgress = { step, done, total };
  for (const listener of runtime.listeners) listener(runtime.lastProgress);
}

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

const ORDER_PROJECTION = { status: 1, deletedAt: 1, fulfillmentStockReservedAt: 1, orderItems: 1 };

function orderItemsOf(order) {
  return Array.isArray(order?.orderItems) ? order.orderItems : [];
}

async function findIn(collection, field, values, projection) {
  const list = [...values];
  const chunks = [];
  for (let i = 0; i < list.length; i += 2000) chunks.push(list.slice(i, i + 2000));
  const results = await Promise.all(chunks.map((chunk) => collection.find({ [field]: { $in: chunk } }, { batchSize: 5000 }).project(projection).toArray()));
  return results.flat();
}

function groupBySku(rows) {
  const map = new Map();
  for (const row of rows) {
    const sku = text(row.sku);
    if (!sku) continue;
    if (!map.has(sku)) map.set(sku, []);
    map.get(sku).push(row);
  }
  return map;
}

// Several listings can share one SKU. Only the matching pair shares stock.
function pairFor(storeList = [], hamodyList = []) {
  if (!storeList.length || !hamodyList.length) return null;
  if (storeList.length === 1 && hamodyList.length === 1) return { store1920: storeList[0], hamody: hamodyList[0], duplicate: false };
  const order = (list) => [...list].sort((a, b) => Number(b.published !== false) - Number(a.published !== false) || String(a._id).localeCompare(String(b._id)));
  const left = order(storeList);
  const right = order(hamodyList);
  for (const a of left) {
    const b = right.find((item) => text(a.slug) && text(item.slug) === text(a.slug));
    if (b) return { store1920: a, hamody: b, duplicate: true };
  }
  for (const a of left) {
    const b = right.find((item) => text(a.name) && text(item.name).toLowerCase() === text(a.name).toLowerCase());
    if (b) return { store1920: a, hamody: b, duplicate: true };
  }
  return { store1920: left[0], hamody: right[0], duplicate: true };
}

function variantStock(variant) {
  const primary = Number(variant?.stock);
  if (Number.isFinite(primary)) return Math.max(0, primary);
  for (const value of [variant?.stockQuantity, variant?.quantity, variant?.inventory, variant?.qty]) {
    if (Number.isFinite(Number(value))) return Math.max(0, Number(value));
  }
  return 0;
}

const isPack = (variant) => Number(variant?.options?.bundleQty) > 0;

function signature(options = {}) {
  const stripped = text(options?.title).replace(PACK_LABEL_SUFFIX, '').replace(PACK_LABEL_TRAILING, '').trim();
  const normalized = { ...options, title: stripped && !PACK_LABEL_TITLE.test(stripped) ? stripped : '' };
  return Object.keys(normalized)
    .filter((key) => !META_KEYS.has(key) && text(normalized[key]) !== '')
    .sort()
    .map((key) => `${key}:${text(normalized[key])}`)
    .join('|');
}

function stockModel(product) {
  const variants = product.hasVariants !== false && Array.isArray(product.variants) ? product.variants : [];
  if (!variants.length) return { shared: true, indexes: [], pools: [] };
  const packs = variants.filter(isPack);
  if (packs.length && new Set(packs.map((variant) => signature(variant.options))).size === 1) {
    return { shared: true, indexes: variants.flatMap((variant, i) => (isPack(variant) ? [i] : [])), pools: [] };
  }
  if (!packs.length && variants.length === 1) return { shared: true, indexes: [0], pools: [] };

  const pools = [];
  const bySignature = new Map();
  const seen = new Map();
  variants.forEach((variant, index) => {
    const stock = variantStock(variant);
    const sig = signature(variant.options);
    if (isPack(variant)) {
      const existing = bySignature.get(sig);
      if (existing) {
        existing.indexes.push(index);
        existing.stock = Math.min(existing.stock, stock);
        return;
      }
      const pool = { key: `pack:${sig}`, stock, indexes: [index] };
      bySignature.set(sig, pool);
      pools.push(pool);
      return;
    }
    const base = `v:${text(variant.sku)}:${sig}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    pools.push({ key: `${base}#${count}`, stock, indexes: [index] });
  });
  return { shared: false, indexes: [], pools };
}

function reconcile(store, hamody, prevStore, prevHamody) {
  const ds = store - prevStore;
  const dh = hamody - prevHamody;
  if (ds === dh) return store;
  if (dh === 0) return store;
  if (ds === 0) return hamody;
  return Math.max(0, prevStore + ds + dh);
}

function writeIndexes(product, indexes, value, set) {
  for (const index of indexes) {
    const variant = product.variants[index];
    if (variantStock(variant) === value) continue;
    set[`variants.${index}.stock`] = value;
    if (variant.stockQuantity !== undefined) set[`variants.${index}.stockQuantity`] = value;
  }
}

function planPair(pair, previous, { source } = {}) {
  const a = pair.store1920;
  const b = pair.hamody;
  const s = qty(a.stockQuantity);
  const h = qty(b.stockQuantity);
  const ma = stockModel(a);
  const mb = stockModel(b);
  const samePair = previous?.store1920Id
    ? previous.store1920Id === String(a._id) && previous.hamodyId === String(b._id)
    : Boolean(previous) && !pair.duplicate;
  const trusted = samePair ? previous : null;

  let next;
  if (source) next = source === 'store1920' ? s : h;
  else if (trusted) next = reconcile(s, h, qty(trusted.store1920), qty(trusted.hamody));
  else next = s;

  const sets = { store1920: {}, hamody: {} };
  const pools = [];

  for (const [id, product, model] of [['store1920', a, ma], ['hamody', b, mb]]) {
    if (qty(product.stockQuantity) !== next) {
      sets[id].stockQuantity = next;
      sets[id].inStock = next > 0;
    }
    if (model.shared && model.indexes.length) {
      const other = id === 'store1920' ? b : a;
      const otherModel = id === 'store1920' ? mb : ma;
      const otherClean = otherModel.shared && otherModel.indexes.length > 0
        && otherModel.indexes.every((i) => variantStock(other.variants[i]) === qty(other.stockQuantity));
      if (qty(product.stockQuantity) !== next || source || otherClean) writeIndexes(product, model.indexes, next, sets[id]);
    }
  }

  const matched = !ma.shared && !mb.shared && ma.pools.length === mb.pools.length
    && ma.pools.every((pool) => mb.pools.some((other) => other.key === pool.key));
  if (matched) {
    const before = new Map((trusted?.pools || []).map((pool) => [pool.key, pool]));
    const sumA = ma.pools.reduce((sum, pool) => sum + pool.stock, 0);
    const sumB = mb.pools.reduce((sum, pool) => sum + pool.stock, 0);
    const fallback = sumB === next && sumA !== next ? 'hamody' : 'store1920';
    for (const pa of ma.pools) {
      const pb = mb.pools.find((pool) => pool.key === pa.key);
      const prev = before.get(pa.key);
      let value;
      if (source) value = source === 'store1920' ? pa.stock : pb.stock;
      else if (prev) value = reconcile(pa.stock, pb.stock, qty(prev.store1920), qty(prev.hamody));
      else value = fallback === 'store1920' ? pa.stock : pb.stock;
      if (pa.stock !== value) writeIndexes(a, pa.indexes, value, sets.store1920);
      if (pb.stock !== value) writeIndexes(b, pb.indexes, value, sets.hamody);
      pools.push({ key: pa.key, store1920: value, hamody: value });
    }
  }

  const state = {
    store1920: next,
    hamody: next,
    store1920Id: String(a._id),
    hamodyId: String(b._id),
    pools,
  };
  return { sets, state };
}

function sameState(previous, state) {
  if (!previous) return false;
  if (previous.store1920 !== state.store1920 || previous.hamody !== state.hamody) return false;
  if (previous.store1920Id !== state.store1920Id || previous.hamodyId !== state.hamodyId) return false;
  const old = previous.pools || [];
  if (old.length !== state.pools.length) return false;
  return state.pools.every((pool, i) => old[i].key === pool.key && old[i].store1920 === pool.store1920 && old[i].hamody === pool.hamody);
}

async function applySet(db, product, set) {
  const fields = Object.keys(set);
  if (!fields.length) return true;
  const filter = { _id: product._id, stockQuantity: product.stockQuantity === undefined ? { $exists: false } : product.stockQuantity };
  for (const field of fields) {
    const match = field.match(/^variants\.(\d+)\.stock$/);
    if (!match) continue;
    const current = product.variants[Number(match[1])].stock;
    filter[field] = current === undefined ? { $exists: false } : current;
  }
  const now = new Date();
  const result = await db.collection('products').updateOne(filter, { $set: { ...set, stockUpdatedAt: now, updatedAt: now } });
  return result.matchedCount === 1;
}

const stateOp = (sku, state) => ({
  updateOne: { filter: { _id: sku }, update: { $set: { ...state, updatedAt: new Date() } }, upsert: true },
});

async function loadPairs(dbs, skus) {
  const load = (id) => (skus
    ? findIn(dbs[id].collection('products'), 'sku', skus, PRODUCT_PROJECTION)
    : dbs[id].collection('products').find({ sku: { $type: 'string', $ne: '' } }, { batchSize: 10000 }).project(PRODUCT_PROJECTION).toArray());
  const [storeRows, hamodyRows] = await Promise.all([load('store1920'), load('hamody')]);
  const storeGroups = groupBySku(storeRows);
  const hamodyGroups = groupBySku(hamodyRows);
  const pairs = [];
  for (const [sku, list] of storeGroups) {
    const pair = pairFor(list, hamodyGroups.get(sku));
    if (!pair) continue;
    if (pair.store1920.advertisementEnabled === true || pair.hamody.advertisementEnabled === true) continue;
    pairs.push({ sku, ...pair });
  }
  return pairs;
}

// Stock itself is mirrored from the observed change on each store. These records
// only keep older sync code from applying the same order a second time.
async function recordOrdersFromStore(dbs, sourceStore) {
  const step = sourceStore === 'store1920' ? 'syncStore1920' : 'syncHamody';
  report(step);
  const sourceDb = dbs[sourceStore];
  const targetDb = dbs[otherStore(sourceStore)];
  const moves = targetDb.collection(MOVE_COLLECTION);

  const [reservedOrders, moveRows] = await Promise.all([
    sourceDb.collection('orders').find({ fulfillmentStockReservedAt: { $gte: SYNC_FROM } }).project(ORDER_PROJECTION).toArray(),
    moves.find({
      $or: [{ sourceStore }, { sourceStore: { $exists: false }, _id: { $regex: `^${sourceStore}:` } }],
    }).project({ orderId: 1, status: 1, reversedAt: 1 }).toArray(),
  ]);
  const moveById = new Map(moveRows.map((move) => [String(move._id), move]));
  const known = new Set(reservedOrders.map((order) => String(order._id)));
  const missingIds = new Set();
  for (const move of moveRows) {
    if (move.status !== 'applied' || !move.orderId) continue;
    const orderId = String(move.orderId);
    if (!known.has(orderId) && ObjectId.isValid(orderId)) missingIds.add(orderId);
  }
  const extraOrders = await findIn(sourceDb.collection('orders'), '_id', [...missingIds].map((id) => new ObjectId(id)), ORDER_PROJECTION);
  const orders = [...reservedOrders, ...extraOrders];
  const items = orders.flatMap(orderItemsOf).filter((item) => inventoryUnits(item) > 0);

  const productIds = new Set(items.map(productIdOf).filter((id) => ObjectId.isValid(id)));
  const sourceProjection = { sku: 1, advertisementEnabled: 1 };
  const sourceRows = await findIn(sourceDb.collection('products'), '_id', [...productIds].map((id) => new ObjectId(id)), sourceProjection);
  const sourceById = new Map(sourceRows.map((row) => [String(row._id), row]));
  const byId = (item) => sourceById.get(productIdOf(item)) || null;
  const fallbackSkus = new Set(items.filter((item) => !byId(item)).map((item) => text(item?.sku)).filter(Boolean));
  const fallbackRows = await findIn(sourceDb.collection('products'), 'sku', fallbackSkus, sourceProjection);
  const sourceBySku = new Map(fallbackRows.map((row) => [row.sku, row]));
  const sourceOf = (item) => byId(item) || sourceBySku.get(text(item?.sku)) || null;

  const candidates = [];
  for (const order of orders) {
    const released = orderReleased(order);
    orderItemsOf(order).forEach((item, index) => {
      const units = inventoryUnits(item);
      if (!units) return;
      const source = sourceOf(item);
      const sku = text(item?.sku || source?.sku);
      if (!sku || source?.advertisementEnabled === true) return;
      const id = `${sourceStore}:${String(order._id)}:${index}:${sku}`;
      const existing = moveById.get(id);
      if (released ? existing?.status !== 'applied' || existing.reversedAt : existing) return;
      candidates.push({ id, order, sku, units, released });
    });
  }
  if (!candidates.length) return 0;

  const targetRows = await findIn(targetDb.collection('products'), 'sku', new Set(candidates.map((c) => c.sku)), { sku: 1, createdAt: 1, advertisementEnabled: 1 });
  const targetBySku = groupBySku(targetRows);
  const ops = [];
  const now = new Date();
  for (const c of candidates) {
    if (c.released) {
      ops.push({ updateOne: { filter: { _id: c.id, status: 'applied' }, update: { $set: { status: 'reversed', reversedAt: now } } } });
      continue;
    }
    const target = targetBySku.get(c.sku)?.[0];
    if (!target || target.advertisementEnabled === true) continue;
    if (target.createdAt && new Date(c.order.fulfillmentStockReservedAt || 0) <= new Date(target.createdAt)) continue;
    ops.push({
      updateOne: {
        filter: { _id: c.id },
        update: { $setOnInsert: { orderId: String(c.order._id), sourceStore, sku: c.sku, units: c.units, status: 'applied', mirrored: true, createdAt: now, appliedAt: now } },
        upsert: true,
      },
    });
  }
  report(step, ops.length, ops.length);
  if (ops.length) await moves.bulkWrite(ops, { ordered: false });
  return ops.length;
}

async function syncStock(dbs) {
  report('syncManual');
  const state = dbs.hamody.collection(STATE_COLLECTION);
  const meta = await state.findOne({ _id: '__meta__' });
  const startedAt = new Date();
  const full = !meta?.updatedAt || Date.now() - runtime.lastFull >= FULL_SCAN_MS;
  const touched = runtime.touched;
  runtime.touched = { store1920: new Set(), hamody: new Set() };
  try {
    return await applyStockSync(dbs, state, meta, startedAt, full, touched);
  } catch (error) {
    for (const id of ['store1920', 'hamody']) for (const value of touched[id]) runtime.touched[id].add(value);
    throw error;
  }
}

async function applyStockSync(dbs, state, meta, startedAt, full, touched) {
  let skus = null;
  if (!full) {
    const since = new Date(new Date(meta.updatedAt).getTime() - 15000);
    const recent = await Promise.all(['store1920', 'hamody'].map((id) => {
      const ids = [...touched[id]].filter((value) => ObjectId.isValid(value)).map((value) => new ObjectId(value));
      const or = [{ updatedAt: { $gte: since } }, { stockUpdatedAt: { $gte: since } }];
      if (ids.length) or.push({ _id: { $in: ids } });
      return dbs[id].collection('products').find({ sku: { $type: 'string', $ne: '' }, $or: or }).project({ sku: 1 }).toArray();
    }));
    skus = [...new Set(recent.flat().map((product) => product.sku))];
  }

  let changed = 0;
  if (!skus || skus.length) {
    const pairs = await loadPairs(dbs, skus);
    const previousRows = skus
      ? await findIn(state, '_id', pairs.map((pair) => pair.sku), {})
      : await state.find({}, { batchSize: 10000 }).toArray();
    const previousBySku = new Map(previousRows.map((row) => [String(row._id), row]));
    const ops = [];
    for (const pair of pairs) {
      const previous = previousBySku.get(pair.sku);
      const plan = planPair(pair, previous);
      const writes = ['store1920', 'hamody'].filter((id) => Object.keys(plan.sets[id]).length);
      const done = [];
      for (const id of writes) {
        if (!(await applySet(dbs[id], pair[id], plan.sets[id]))) break;
        done.push(id);
      }
      if (done.length !== writes.length) {
        runtime.touched.store1920.add(String(pair.store1920._id));
        runtime.touched.hamody.add(String(pair.hamody._id));
        if (done.length) {
          const failed = writes[done.length];
          const retry = { ...plan.state, [failed]: qty(pair[failed].stockQuantity) };
          const winner = done[0];
          retry[winner] = qty(pair[winner].stockQuantity);
          retry.pools = plan.state.pools.map((pool) => ({
            ...pool,
            [failed]: stockModel(pair[failed]).pools.find((p) => p.key === pool.key)?.stock ?? pool[failed],
            [winner]: stockModel(pair[winner]).pools.find((p) => p.key === pool.key)?.stock ?? pool[winner],
          }));
          ops.push(stateOp(pair.sku, retry));
        }
        continue;
      }
      if (writes.length) changed += 1;
      if (!sameState(previous, plan.state)) ops.push(stateOp(pair.sku, plan.state));
    }
    for (let i = 0; i < ops.length; i += 2000) await state.bulkWrite(ops.slice(i, i + 2000), { ordered: false });
  }
  if (full) runtime.lastFull = Date.now();
  await state.updateOne({ _id: '__meta__' }, { $set: { updatedAt: startedAt } }, { upsert: true });
  return changed;
}

async function databases() {
  const [store1920, hamody] = await Promise.all([getStoreDb('store1920'), getStoreDb('hamody')]);
  return { store1920, hamody };
}

async function withLease(dbs, task) {
  const locks = dbs.hamody.collection(STATE_COLLECTION);
  const owner = randomUUID();
  const deadline = Date.now() + LEASE_MS;
  for (;;) {
    const now = new Date();
    try {
      await locks.updateOne(
        { _id: '__lock__', $or: [{ until: { $lte: now } }, { until: { $exists: false } }] },
        { $set: { owner, until: new Date(now.getTime() + LEASE_MS) } },
        { upsert: true },
      );
      break;
    } catch (error) {
      if (error?.code !== 11000) throw error;
      if (Date.now() > deadline) throw new Error('Stock sync is busy. Try again in a moment.');
      await sleep(250);
    }
  }
  const renew = setInterval(() => {
    locks.updateOne({ _id: '__lock__', owner }, { $set: { until: new Date(Date.now() + LEASE_MS) } }).catch(() => {});
  }, LEASE_MS / 3);
  renew.unref?.();
  try {
    return await task();
  } finally {
    clearInterval(renew);
    await locks.updateOne({ _id: '__lock__', owner }, { $set: { until: new Date(0) } }).catch(() => {});
  }
}

function markChanged() {
  invalidateCompareCache();
  if (globalThis.__inventoryCatalog) {
    globalThis.__inventoryCatalog.rows = null;
    globalThis.__inventoryCatalog.at = 0;
  }
  runtime.status.changedAt = new Date().toISOString();
  runtime.status.version += 1;
}

async function runSync() {
  const dbs = await databases();
  try {
    const result = await withLease(dbs, async () => {
      const fromStore1920 = await recordOrdersFromStore(dbs, 'store1920');
      const fromHamody = await recordOrdersFromStore(dbs, 'hamody');
      const manual = await syncStock(dbs);
      return { changed: manual, fromStore1920, fromHamody, manual };
    });
    runtime.status.lastRunAt = new Date().toISOString();
    runtime.status.error = '';
    if (result.changed || result.fromStore1920 || result.fromHamody) markChanged();
    return result;
  } catch (error) {
    runtime.status.error = error?.message || 'Stock sync failed';
    throw error;
  }
}

export async function syncSharedStock(onProgress) {
  if (!runtime.running) {
    runtime.lastProgress = null;
    runtime.running = runSync().finally(() => {
      runtime.running = null;
    });
  }
  if (!onProgress) return runtime.running;
  runtime.listeners.add(onProgress);
  if (runtime.lastProgress) onProgress(runtime.lastProgress);
  try {
    return await runtime.running;
  } finally {
    runtime.listeners.delete(onProgress);
  }
}

export async function withStockLock(task) {
  try {
    await syncSharedStock();
  } catch (error) {
    console.error('Cross-store stock sync failed', error);
  }
  while (runtime.running) await runtime.running.catch(() => {});
  const job = databases().then((dbs) => withLease(dbs, task));
  runtime.running = job.then(() => ({ changed: 1 }), () => ({ changed: 1 })).finally(() => {
    runtime.running = null;
  });
  runtime.lastProgress = null;
  return job;
}

export async function recordSharedStock(entries) {
  const skus = [...new Set(entries.map((entry) => entry.sku).filter(Boolean))];
  if (!skus.length) return;
  const dbs = await databases();
  const pairs = await loadPairs(dbs, skus);
  const ops = pairs.map((pair) => {
    const ma = stockModel(pair.store1920);
    const mb = stockModel(pair.hamody);
    const matched = !ma.shared && !mb.shared && ma.pools.length === mb.pools.length
      && ma.pools.every((pool) => mb.pools.some((other) => other.key === pool.key));
    return stateOp(pair.sku, {
      store1920: qty(pair.store1920.stockQuantity),
      hamody: qty(pair.hamody.stockQuantity),
      store1920Id: String(pair.store1920._id),
      hamodyId: String(pair.hamody._id),
      pools: matched ? ma.pools.map((pool) => ({ key: pool.key, store1920: pool.stock, hamody: mb.pools.find((o) => o.key === pool.key).stock })) : [],
    });
  });
  if (ops.length) await dbs.hamody.collection(STATE_COLLECTION).bulkWrite(ops, { ordered: false });
  markChanged();
}

export async function mirrorStockToOtherStore(storeId, productId) {
  if (!ObjectId.isValid(productId)) return;
  const dbs = await databases();
  const source = await dbs[storeId].collection('products').findOne({ _id: new ObjectId(productId) }, { projection: { sku: 1 } });
  if (!text(source?.sku)) return;
  await withLease(dbs, async () => {
    const [pair] = await loadPairs(dbs, [source.sku]);
    if (!pair || String(pair[storeId]._id) !== String(source._id)) return;
    const plan = planPair(pair, null, { source: storeId });
    for (const id of ['store1920', 'hamody']) {
      if (!(await applySet(dbs[id], pair[id], plan.sets[id]))) throw new Error('Stock changed while mirroring');
    }
    await dbs.hamody.collection(STATE_COLLECTION).bulkWrite([stateOp(pair.sku, plan.state)]);
  });
  markChanged();
}

export function noteStockChange(storeId, productId) {
  if (productId) runtime.touched[storeId]?.add(String(productId));
}

export function stockSyncStatus() {
  return { ...runtime.status, syncing: Boolean(runtime.running) };
}

export function setStockSyncStatus(patch) {
  Object.assign(runtime.status, patch);
}

export async function syncStore1920OrdersToHamody() {
  return syncSharedStock();
}
