import { getStoreDb } from '@/lib/mongo';
import { RETURN_CLONE_FILTER } from '@/lib/warehouseLookup';
import { serializeWarehouseOrdersHydrated } from '@/lib/warehouseSerialize';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const q = String(searchParams.get('q') || '').trim();
    const db = await getStoreDb(context.storeId);
    const query = {
      deletedAt: null,
      storeId: String(context.mongoStoreId),
      ...RETURN_CLONE_FILTER,
    };
    if (q) {
      const found = await db.collection('orders').find({
        ...query,
        $or: [
          { trackingId: q },
          { 'waslah.emxTrackingNumber': q },
          { 'waslah.trackingNumber': q },
          { 'nextdrop.awbNumber': q },
          { 'waslah.reference': q },
          ...(/^\d+$/.test(q) ? [{ shortOrderNumber: Number(q) }] : []),
        ],
      }).sort({ createdAt: -1 }).limit(50).toArray();
      return warehouseJson({ orders: await serializeWarehouseOrdersHydrated(context.storeId, found) });
    }

    const orders = await db.collection('orders')
      .find(query)
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
    return warehouseJson({ orders: await serializeWarehouseOrdersHydrated(context.storeId, orders) });
  });
}
