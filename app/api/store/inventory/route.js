import { addInventoryStock, listStoreInventory } from '@/lib/warehouseInventory';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const result = await listStoreInventory({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      q: searchParams.get('q') || '',
      productId: searchParams.get('productId') || '',
      suggest: searchParams.get('suggest') === 'true',
      todayOnly: searchParams.get('todayOnly') === 'true',
      fromDate: searchParams.get('fromDate') || '',
      toDate: searchParams.get('toDate') || '',
      historyOnly: searchParams.get('historyOnly') !== 'false',
      page: searchParams.get('page') || 1,
      limit: searchParams.get('limit') || 25,
    });
    return warehouseJson(result);
  });
}

export async function PATCH(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const body = await request.json().catch(() => ({}));
    const result = await addInventoryStock({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      body,
      actor: { ...context.actor, role: context.access?.accessRole || 'seller' },
      source: 'inventory_page',
    });
    if (!result.ok) return warehouseJson({ error: result.error }, result.status || 400);
    return warehouseJson({ success: true, product: result.product, message: result.message });
  });
}
