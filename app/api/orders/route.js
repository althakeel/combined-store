import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getOrderDetail, getOrders } from '@/lib/queries';
import { ORDER_STEPS, progressResponse } from '@/lib/loadProgress';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const denied = await authorize('orders');
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const storeId = params.get('storeId');
  const orderId = params.get('orderId');
  if (storeId && orderId) {
    const order = await getOrderDetail(storeId, orderId);
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    return NextResponse.json({ order });
  }

  return progressResponse(request, ORDER_STEPS, (onProgress) => getOrders({
    store: params.get('store') || 'all',
    q: params.get('q') || '',
    status: params.get('status') || 'ALL',
    courier: params.get('courier') || 'all',
    from: params.get('from') || '',
    to: params.get('to') || '',
    duplicates: params.get('duplicates') || '',
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
    onProgress,
  }));
}
