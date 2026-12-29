import { listReturnedWarehouseOrders } from '@/lib/warehousePack';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const result = await listReturnedWarehouseOrders({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      page: searchParams.get('page') || '1',
      limit: searchParams.get('limit') || '50',
      fromDate: searchParams.get('fromDate') || '',
      toDate: searchParams.get('toDate') || '',
    });
    if (result.error) return warehouseJson({ error: result.error }, result.status || 400);
    return warehouseJson({ success: true, ...result });
  });
}
