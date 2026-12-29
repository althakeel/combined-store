import { runCourierAction } from '@/lib/courierBridge';
import { reloadWarehouseOrder } from '@/lib/warehouseLookup';
import { nextDropAwb, waslahAwb } from '@/lib/courier';

function isNextDropOnly(order) {
  return Boolean(nextDropAwb(order)) && !waslahAwb(order) && !order?.waslah?.orderId;
}

export async function refreshWaslahIfNeeded(storeId, order, live) {
  if (!live || !order) {
    return { order, liveSync: live ? { changed: false, skipped: true, error: null } : null };
  }
  if (isNextDropOnly(order)) {
    return { order, liveSync: { changed: false, skipped: true, error: null } };
  }
  if (!order?.waslah?.orderId && !waslahAwb(order)) {
    return { order, liveSync: { changed: false, skipped: true, error: null } };
  }
  try {
    await runCourierAction({
      storeId,
      orderId: String(order._id),
      action: 'refresh',
    });
    const refreshed = await reloadWarehouseOrder(storeId, order._id);
    return {
      order: refreshed || order,
      liveSync: { changed: true, skipped: false, error: null },
    };
  } catch (error) {
    return {
      order,
      liveSync: { changed: false, skipped: false, error: error?.message || 'Live sync failed' },
    };
  }
}

export async function refreshWaslahPage(storeId, orders, live) {
  if (!live || !orders.length) return { orders, liveSync: live ? { requested: true, refreshed: 0 } : null };
  const next = [];
  let refreshed = 0;
  for (const order of orders.slice(0, 20)) {
    const result = await refreshWaslahIfNeeded(storeId, order, true);
    next.push(result.order);
    if (result.liveSync?.changed) refreshed += 1;
  }
  return {
    orders: [...next, ...orders.slice(20)],
    liveSync: { requested: true, refreshed },
  };
}
