import { getStoreDb } from '@/lib/mongo';
import { noteStockChange, setStockSyncStatus, syncSharedStock } from '@/lib/crossStoreStock';

const SETTLE_MS = 1500;
const MAX_WAIT_MS = 6000;
const POLL_MS = 20000;
const STORES = ['store1920', 'hamody'];

const PRODUCT_FIELDS = /^(stockQuantity|inStock|sku|slug|advertisementEnabled|stockUpdatedAt|hasVariants|variants(\.|$))/;
const ORDER_FIELDS = /^(status|deletedAt|fulfillmentStockReservedAt|orderItems(\.|$))/;

const watcher = globalThis.__stockSyncWatcher || (globalThis.__stockSyncWatcher = {
  started: false, timer: null, firstAt: 0, busy: false, again: false, streams: {},
});

function relevant(event) {
  const collection = event.ns?.coll;
  if (event.operationType !== 'update') return true;
  const update = event.updateDescription || {};
  const fields = [...Object.keys(update.updatedFields || {}), ...(update.removedFields || [])];
  const pattern = collection === 'orders' ? ORDER_FIELDS : PRODUCT_FIELDS;
  return fields.some((field) => pattern.test(field));
}

async function tick() {
  watcher.timer = null;
  watcher.firstAt = 0;
  if (watcher.busy) {
    watcher.again = true;
    return;
  }
  watcher.busy = true;
  try {
    await syncSharedStock();
  } catch (error) {
    console.error('Automatic stock sync failed', error?.message || error);
  } finally {
    watcher.busy = false;
    if (watcher.again) {
      watcher.again = false;
      schedule();
    }
  }
}

function schedule(delay = SETTLE_MS) {
  const now = Date.now();
  if (!watcher.firstAt) watcher.firstAt = now;
  if (watcher.timer) clearTimeout(watcher.timer);
  const wait = Math.max(0, Math.min(delay, watcher.firstAt + MAX_WAIT_MS - now));
  watcher.timer = setTimeout(tick, wait);
  watcher.timer.unref?.();
}

function updateLive() {
  setStockSyncStatus({ live: STORES.every((id) => watcher.streams[id]) });
}

async function watch(storeId) {
  let stream;
  try {
    const db = await getStoreDb(storeId);
    stream = db.watch([
      { $match: { 'ns.coll': { $in: ['products', 'orders'] }, operationType: { $in: ['insert', 'update', 'replace'] } } },
      { $project: { _id: 1, ns: 1, operationType: 1, documentKey: 1, updateDescription: 1 } },
    ]);
    watcher.streams[storeId] = stream;
    updateLive();
    for await (const event of stream) {
      if (!relevant(event)) continue;
      if (event.ns.coll === 'products') noteStockChange(storeId, event.documentKey?._id);
      schedule();
    }
  } catch (error) {
    console.error(`Stock watch for ${storeId} stopped`, error?.message || error);
  } finally {
    watcher.streams[storeId] = null;
    updateLive();
    await stream?.close().catch(() => {});
    const retry = setTimeout(() => watch(storeId), 10000);
    retry.unref?.();
  }
}

export function startStockSync() {
  if (watcher.started || process.env.STOCK_SYNC === 'off') return;
  watcher.started = true;
  setStockSyncStatus({ watching: true });
  for (const id of STORES) watch(id);
  schedule(0);
  const poll = setInterval(() => {
    if (!watcher.timer && !watcher.busy) schedule(0);
  }, POLL_MS);
  poll.unref?.();
}
