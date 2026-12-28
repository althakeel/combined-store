import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { courierConfig, courierLabel, courierLabels, runCourierAction } from '@/lib/courierBridge';
import { getOrderDetail } from '@/lib/queries';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function errorResponse(error) {
  const status = error?.status >= 400 && error.status < 600 ? error.status : 500;
  return NextResponse.json({
    error: error?.message || 'Courier request failed',
    code: error?.code || '',
    hint: error?.hint || '',
    issues: error?.issues || [],
  }, { status: status === 401 ? 502 : status });
}

export async function GET(request) {
  const denied = await authorize('orders');
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const storeId = params.get('storeId') || '';
  const orderId = params.get('orderId') || '';
  try {
    if (orderId) {
      const order = await getOrderDetail(storeId, orderId);
      if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      return NextResponse.json({ order });
    }
    return NextResponse.json({ config: await courierConfig(storeId) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request) {
  const denied = await authorize(['orders', 'manifest']);
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  if (body.action !== 'labels' && body.action !== 'label') {
    const blocked = await authorize('orders', 'edit');
    if (blocked) return blocked;
  }
  try {
    if (body.action === 'labels') {
      if (body.confirm !== true) return NextResponse.json({ error: 'Please confirm this courier action.' }, { status: 400 });
      const { buffer, fileName, included, missing } = await courierLabels(body.orders);
      return new Response(buffer, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${fileName}"`,
          'Cache-Control': 'no-store',
          'X-Labels-Included': String(included.length),
          'X-Labels-Missing': encodeURIComponent(JSON.stringify(missing.map((item) => ({ ...item, error: item.error.slice(0, 120) })).slice(0, 20))),
        },
      });
    }
    if (body.action === 'label') {
      if (body.confirm !== true) return NextResponse.json({ error: 'Please confirm this courier action.' }, { status: 400 });
      const orderIds = Array.isArray(body.orderIds) ? body.orderIds : [body.orderId];
      const { buffer, fileName } = await courierLabel({ storeId: body.storeId, orderIds });
      return new Response(buffer, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="${String(fileName).replace(/[^\w.-]/g, '_')}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    const result = await runCourierAction(body);
    if (result.preview) return NextResponse.json(result);
    return NextResponse.json({ ...result, order: await getOrderDetail(body.storeId, body.orderId) });
  } catch (error) {
    return errorResponse(error);
  }
}
