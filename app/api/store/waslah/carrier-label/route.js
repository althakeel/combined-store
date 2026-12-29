import { NextResponse } from 'next/server';
import { courierLabel } from '@/lib/courierBridge';
import { findWarehouseOrderById } from '@/lib/warehouseLookup';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const orderId = String(new URL(request.url).searchParams.get('orderId') || '').trim();
    if (!orderId) return warehouseJson({ error: 'orderId is required' }, 400);
    const found = await findWarehouseOrderById(context.storeId, orderId);
    if (!found.order) return warehouseJson({ error: 'Order not found' }, 404);
    try {
      const label = await courierLabel({ storeId: context.storeId, orderIds: [orderId] });
      return new NextResponse(label.buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${label.fileName || 'carrier-label.pdf'}"`,
        },
      });
    } catch (error) {
      return warehouseJson({ error: error?.message || 'Label is not ready' }, error?.status || 404);
    }
  });
}
