import { getStoreDb } from '@/lib/mongo';
import { dubaiDayEnd, dubaiDayStart, RETURN_CLONE_FILTER } from '@/lib/warehouseLookup';
import { serializeWarehouseOrdersHydrated } from '@/lib/warehouseSerialize';
import { refreshWaslahPage } from '@/lib/warehouseLive';
import { liveFlag, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function escapeRegex(value = '') {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function GET(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '50', 10) || 50));
    const statusParam = String(searchParams.get('status') || '').trim();
    const fromDate = String(searchParams.get('fromDate') || '').trim();
    const toDate = String(searchParams.get('toDate') || '').trim();
    const q = String(searchParams.get('q') || '').trim();
    const shipment = String(searchParams.get('shipment') || '').trim().toLowerCase();
    const live = liveFlag(searchParams.get('live'));

    const query = {
      deletedAt: null,
      storeId: String(context.mongoStoreId),
      ...RETURN_CLONE_FILTER,
    };

    if (statusParam) {
      const statuses = statusParam.split(',').map((value) => value.trim().toUpperCase()).filter(Boolean);
      if (statuses.length) query.status = { $in: statuses };
    }

    const createdAt = {};
    if (fromDate) {
      const from = dubaiDayStart(fromDate);
      if (!from) return warehouseJson({ error: 'fromDate must be YYYY-MM-DD' }, 400);
      createdAt.$gte = from;
    }
    if (toDate) {
      const to = dubaiDayEnd(toDate);
      if (!to) return warehouseJson({ error: 'toDate must be YYYY-MM-DD' }, 400);
      createdAt.$lte = to;
    }
    if (Object.keys(createdAt).length) query.createdAt = createdAt;

    if (shipment === 'waslah' || shipment === 'created') {
      query['waslah.orderId'] = { $exists: true, $nin: [null, ''] };
    }

    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const or = [
        { guestName: rx },
        { guestPhone: rx },
        { guestEmail: rx },
        { trackingId: rx },
        { 'waslah.emxTrackingNumber': rx },
        { 'waslah.waslahTrackingNumber': rx },
        { 'waslah.reference': rx },
        { 'waslah.orderId': rx },
        { 'nextdrop.awbNumber': rx },
        { 'shippingAddress.phone': rx },
        { 'shippingAddress.name': rx },
        { 'shippingAddress.city': rx },
      ];
      if (/^\d+$/.test(q)) or.push({ shortOrderNumber: Number(q) });
      query.$or = or;
    }

    const db = await getStoreDb(context.storeId);
    const ordersCol = db.collection('orders');
    const total = await ordersCol.countDocuments(query);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    let orders = await ordersCol.find(query)
      .sort({ createdAt: -1, shortOrderNumber: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();

    const liveResult = await refreshWaslahPage(context.storeId, orders, live);
    orders = liveResult.orders;

    return warehouseJson({
      success: true,
      mode: 'orders',
      page,
      limit,
      total,
      totalPages,
      filters: {
        status: statusParam || null,
        fromDate: fromDate || null,
        toDate: toDate || null,
        q: q || null,
        shipment: shipment || null,
        live,
      },
      liveSync: liveResult.liveSync,
      orders: await serializeWarehouseOrdersHydrated(context.storeId, orders),
    });
  });
}
