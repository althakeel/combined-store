import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getOrderDetail, getOrders } from '@/lib/queries';
import { syncSharedStock } from '@/lib/crossStoreStock';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  try {
    await syncSharedStock();
  } catch (error) {
    console.error('Cross-store stock sync failed', error);
  }
  const params = new URL(request.url).searchParams;
  const storeId = params.get('storeId');
  const orderId = params.get('orderId');
  if (storeId && orderId) {
    const order = await getOrderDetail(storeId, orderId);
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    return NextResponse.json({ order });
  }

  const data = await getOrders({
    store: params.get('store') || 'all',
    q: params.get('q') || '',
    status: params.get('status') || 'ALL',
    courier: params.get('courier') || 'all',
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
  });
  return NextResponse.json(data);
}
