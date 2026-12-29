import { runCourierAction } from '@/lib/courierBridge';
import { findWarehouseOrderById } from '@/lib/warehouseLookup';
import { serializeWarehouseOrderHydrated } from '@/lib/warehouseSerialize';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const body = await request.json().catch(() => ({}));
    const orderId = String(body?.orderId || '').trim();
    if (!orderId) return warehouseJson({ error: 'orderId is required' }, 400);
    const found = await findWarehouseOrderById(context.storeId, orderId);
    if (!found.order) return warehouseJson({ error: 'Order not found' }, 404);
    if (!found.order?.waslah?.orderId) {
      return warehouseJson({ error: 'This order does not have a Waslah shipment yet. Book it on the seller Orders page first.' }, 400);
    }
    try {
      const result = await runCourierAction({
        storeId: context.storeId,
        orderId,
        action: 'pickup',
        confirm: true,
        pickup: body?.pickupInfo || body?.pickup || {},
      });
      const refreshed = await findWarehouseOrderById(context.storeId, orderId);
      return warehouseJson({
        success: true,
        message: result.message || 'Pickup scheduled',
        order: await serializeWarehouseOrderHydrated(context.storeId, refreshed.order),
      });
    } catch (error) {
      return warehouseJson({ error: error?.message || 'Failed to schedule pickup' }, error?.status || 400);
    }
  });
}
