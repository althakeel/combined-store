import { listInventoryHistory } from '@/lib/warehouseInventory';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const result = await listInventoryHistory({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      page: searchParams.get('page') || 1,
      limit: searchParams.get('limit') || 50,
      todayOnly: searchParams.get('todayOnly') === 'true',
      fromDate: searchParams.get('fromDate') || '',
      toDate: searchParams.get('toDate') || '',
      q: searchParams.get('q') || '',
      productId: searchParams.get('productId') || '',
    });
    return warehouseJson(result);
  });
}
