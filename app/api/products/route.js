import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getProducts, listFilteredProductKeys } from '@/lib/queries';
import { syncSharedStock } from '@/lib/crossStoreStock';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const params = new URL(request.url).searchParams;
  const filters = {
    store: params.get('store') || 'all',
    q: params.get('q') || '',
    stock: params.get('stock') || 'all',
    published: params.get('published') || 'all',
    priceCompare: params.get('priceCompare') || 'all',
    belowKind: params.get('belowKind') || '',
    belowAmount: params.get('belowAmount') || '',
  };
  if (params.get('keys') === '1') {
    const data = await listFilteredProductKeys(filters);
    return NextResponse.json(data);
  }
  try {
    await syncSharedStock();
  } catch (error) {
    console.error('Cross-store stock sync failed', error);
  }
  const data = await getProducts({
    ...filters,
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
  });
  return NextResponse.json(data);
}
