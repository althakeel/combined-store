import {
  collectWarehouseReturnScan,
  formatWarehouseReturnScanResponse,
} from '@/lib/warehouseReturn';
import { bodyLookup, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const body = await request.json().catch(() => ({}));
    const q = bodyLookup(body);
    const orderId = String(body?.orderId || body?.id || '').trim();
    if (!q && !orderId) return warehouseJson({ error: 'q, awb, or orderId is required' }, 400);
    const result = await collectWarehouseReturnScan({
      storeId: context.storeId,
      orderId,
      q,
      type: body?.type || body?.status || body?.outcome || '',
      notes: String(body?.notes || '').trim(),
      force: Boolean(body?.force),
      restock: body?.restock === false ? false : true,
      itemIndexes: Array.isArray(body?.itemIndexes)
        ? body.itemIndexes.map((value) => Number(value)).filter((value) => Number.isFinite(value))
        : null,
      actor: context.actor,
    });
    return warehouseJson(formatWarehouseReturnScanResponse(result), result.ok ? 200 : (result.status || 400));
  });
}
