import { addInventoryStock, searchWarehouseInventory } from '@/lib/warehouseInventory';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { deviceOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const q = String(searchParams.get('q') || '').trim();
    const limit = Math.min(12, Math.max(1, Number(searchParams.get('limit') || 12)));
    if (!q) return warehouseJson({ suggestions: [] });
    const suggestions = await searchWarehouseInventory({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      q,
      limit,
      exactFirst: true,
    });
    return warehouseJson({ suggestions });
  });
}

export async function PATCH(request) {
  return withWarehouseAuth(request, { deviceOnly: true }, async (context) => {
    const body = await request.json().catch(() => ({}));
    const result = await addInventoryStock({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      body,
      actor: { uid: 'warehouse-scanner', name: 'Warehouse Scanner', email: '', role: 'warehouse' },
      source: 'warehouse_scanner',
    });
    if (!result.ok) return warehouseJson({ error: result.error }, result.status || 400);
    return warehouseJson({ success: true, product: result.product, message: result.message });
  });
}
