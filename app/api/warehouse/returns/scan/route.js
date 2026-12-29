import {
  collectWarehouseReturnScan,
  formatWarehouseReturnScanResponse,
  lookupWarehouseReturnScan,
} from '@/lib/warehouseReturn';
import { bodyLookup, readLookup, warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function parseItemIndexes(body = {}) {
  if (!Array.isArray(body?.itemIndexes)) return null;
  return body.itemIndexes.map((value) => Number(value)).filter((value) => Number.isFinite(value));
}

export async function GET(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const { searchParams } = new URL(request.url);
    const q = readLookup(searchParams);
    const orderId = String(searchParams.get('orderId') || searchParams.get('id') || '').trim();
    if (!q && !orderId) return warehouseJson({ error: 'q or orderId is required' }, 400);
    const result = await lookupWarehouseReturnScan({ storeId: context.storeId, q, orderId });
    return warehouseJson(formatWarehouseReturnScanResponse(result), result.ok ? 200 : (result.status || 400));
  });
}

export async function POST(request) {
  return withWarehouseAuth(request, {}, async (context) => {
    const body = await request.json().catch(() => ({}));
    const q = bodyLookup(body);
    const orderId = String(body?.orderId || body?.id || '').trim();
    if (!q && !orderId) return warehouseJson({ error: 'q, awb, scan, or orderId is required' }, 400);
    const action = String(body?.action || '').trim().toLowerCase();
    const shouldCollect = action === 'collect' || action === 'confirm' || body?.confirm === true;
    const result = shouldCollect
      ? await collectWarehouseReturnScan({
        storeId: context.storeId,
        orderId,
        q,
        type: body?.type || body?.status || body?.outcome || '',
        notes: String(body?.notes || '').trim(),
        force: Boolean(body?.force),
        restock: body?.restock === false ? false : true,
        itemIndexes: parseItemIndexes(body),
        actor: context.actor,
      })
      : await lookupWarehouseReturnScan({ storeId: context.storeId, orderId, q });
    return warehouseJson(formatWarehouseReturnScanResponse(result), result.ok ? 200 : (result.status || 400));
  });
}
