import { findWarehouseOrderById, notFoundPayload } from '@/lib/warehouseLookup';
import { serializeWarehouseOrderHydrated } from '@/lib/warehouseSerialize';
import { refreshWaslahIfNeeded } from '@/lib/warehouseLive';
import { liveFlag, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function load(context, orderId, live) {
  if (!/^[a-f\d]{24}$/i.test(orderId)) return warehouseJson({ error: 'Valid orderId is required' }, 400);
  const found = await findWarehouseOrderById(context.storeId, orderId);
  if (!found.order) return warehouseJson(notFoundPayload(orderId, found.wrongStore), 404);
  const refreshed = await refreshWaslahIfNeeded(context.storeId, found.order, live);
  return { order: refreshed.order, liveSync: refreshed.liveSync };
}

export async function GET(request, { params }) {
  return withWarehouseAuth(request, {}, async (context) => {
    const { orderId } = await params;
    const live = liveFlag(new URL(request.url).searchParams.get('live'));
    const result = await load(context, String(orderId || '').trim(), live);
    if (result instanceof Response) return result;
    return warehouseJson({
      success: true,
      liveSync: result.liveSync,
      order: await serializeWarehouseOrderHydrated(context.storeId, result.order),
    });
  });
}

export async function POST(request, { params }) {
  return withWarehouseAuth(request, {}, async (context) => {
    const { orderId } = await params;
    const result = await load(context, String(orderId || '').trim(), true);
    if (result instanceof Response) return result;
    return warehouseJson({
      success: true,
      changed: Boolean(result.liveSync?.changed),
      skipped: Boolean(result.liveSync?.skipped),
      error: result.liveSync?.error || null,
      order: await serializeWarehouseOrderHydrated(context.storeId, result.order),
    });
  });
}
