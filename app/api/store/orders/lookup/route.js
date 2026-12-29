import { findWarehouseOrder, notFoundPayload } from '@/lib/warehouseLookup';
import { serializeWarehouseOrderHydrated } from '@/lib/warehouseSerialize';
import { refreshWaslahIfNeeded } from '@/lib/warehouseLive';
import { liveFlag, readLookup, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const q = readLookup(searchParams);
    if (!q) return warehouseJson({ error: 'q is required' }, 400);
    const found = await findWarehouseOrder(context.storeId, q);
    if (!found.order) return warehouseJson(notFoundPayload(q, found.wrongStore), 404);
    const live = liveFlag(searchParams.get('withWaslah') || searchParams.get('live'));
    const refreshed = await refreshWaslahIfNeeded(context.storeId, found.order, live);
    return warehouseJson({
      order: await serializeWarehouseOrderHydrated(context.storeId, refreshed.order),
    });
  });
}
