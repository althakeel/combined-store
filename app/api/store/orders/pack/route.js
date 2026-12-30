import { packWarehouseOrder } from '@/lib/warehousePack';
import { resolveWarehouseStoreForContext } from '@/lib/warehouseLookup';
import { warehouseJson, withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const body = await request.json().catch(() => ({}));
    const orderId = String(body?.orderId || body?.id || '').trim();
    const q = String(body?.q || body?.awb || body?.trackingId || body?.orderNo || '').trim();
    if (!orderId && !q) {
      return warehouseJson({ error: 'Provide orderId or q (AWB / order number)' }, 400);
    }
    const located = await resolveWarehouseStoreForContext(context, { orderId, q });
    const result = await packWarehouseOrder({
      storeId: located.storeId || context.storeId,
      orderId,
      q,
      notes: String(body?.notes || '').trim(),
      force: Boolean(body?.force),
      resendEmail: Boolean(body?.resendEmail || body?.resend),
      actor: context.actor,
    });
    if (!result.ok) {
      return warehouseJson({
        error: result.error,
        code: result.code || undefined,
        order: result.order || null,
        warehousePacking: result.order?.warehousePacking || null,
      }, result.status || 400);
    }
    return warehouseJson({
      success: true,
      alreadyPacked: Boolean(result.alreadyPacked),
      statusChanged: Boolean(result.statusChanged),
      previousStatus: result.previousStatus || null,
      status: result.status || result.order?.status || null,
      emailSent: Boolean(result.emailSent),
      emailError: result.emailError || null,
      message: result.message,
      warehousePacking: result.warehousePacking,
      order: result.order,
    });
  });
}
