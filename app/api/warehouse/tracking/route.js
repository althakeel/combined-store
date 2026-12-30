import { getStoreDb } from '@/lib/mongo';
import { findWarehouseOrderForContext, notFoundPayload } from '@/lib/warehouseLookup';
import { serializeWarehouseOrderHydrated, serializeWarehouseOrdersHydrated, WAREHOUSE_TRACKING_QUEUE_STATUSES } from '@/lib/warehouseSerialize';
import { refreshWaslahIfNeeded } from '@/lib/warehouseLive';
import { bodyLookup, liveFlag, readLookup, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function lookupResponse(context, lookup, live) {
  const found = await findWarehouseOrderForContext(context, lookup);
  if (!found.order) return warehouseJson(notFoundPayload(lookup, found.wrongStore), 404);
  const refreshed = await refreshWaslahIfNeeded(found.storeId, found.order, live);
  return warehouseJson({
    success: true,
    mode: 'lookup',
    q: lookup,
    storeId: found.storeId,
    liveSync: refreshed.liveSync,
    order: await serializeWarehouseOrderHydrated(found.storeId, refreshed.order),
  });
}

export async function GET(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const { searchParams } = new URL(request.url);
    const lookup = readLookup(searchParams);
    const live = liveFlag(searchParams.get('live'));
    if (lookup) return lookupResponse(context, lookup, live);

    const packedFilter = String(searchParams.get('packed') || '').trim().toLowerCase();
    const pickupFilter = String(searchParams.get('pickup') || '').trim().toLowerCase();
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || 50)));
    const statusParam = String(searchParams.get('status') || '').trim();
    const statuses = statusParam
      ? statusParam.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)
      : WAREHOUSE_TRACKING_QUEUE_STATUSES;

    const query = {
      deletedAt: null,
      storeId: String(context.mongoStoreId),
      status: { $in: statuses },
    };
    if (packedFilter === 'true' || packedFilter === '1') query['warehousePacking.packed'] = true;
    else if (packedFilter === 'false' || packedFilter === '0') {
      query.$or = [
        { 'warehousePacking.packed': { $ne: true } },
        { warehousePacking: { $exists: false } },
      ];
    }
    if (pickupFilter === 'requested') query['waslah.pickupRequestedAt'] = { $exists: true, $ne: null };
    else if (pickupFilter === 'pending') {
      query['waslah.orderId'] = { $exists: true, $nin: [null, ''] };
      query.$and = [{
        $or: [
          { 'waslah.pickupRequestedAt': { $exists: false } },
          { 'waslah.pickupRequestedAt': null },
        ],
      }];
    }

    const db = await getStoreDb(context.storeId);
    const orders = await db.collection('orders').find(query).sort({ updatedAt: -1, createdAt: -1 }).limit(limit).toArray();
    return warehouseJson({
      success: true,
      mode: 'list',
      count: orders.length,
      limit,
      filters: { status: statuses, packed: packedFilter || null, pickup: pickupFilter || null },
      orders: await serializeWarehouseOrdersHydrated(context.storeId, orders),
    });
  });
}

export async function POST(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const body = await request.json().catch(() => ({}));
    const lookup = bodyLookup(body);
    if (!lookup) return warehouseJson({ error: 'q, awb, tracking, or orderId is required' }, 400);
    const live = body?.live !== false;
    return lookupResponse(context, lookup, live);
  });
}
