import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getProducts, listFilteredProductKeys } from '@/lib/queries';
import { PRODUCT_STEPS, progressResponse } from '@/lib/loadProgress';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const denied = await authorize('products');
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const filters = {
    store: params.get('store') || 'all',
    q: params.get('q') || '',
    stock: params.get('stock') || 'all',
    published: params.get('published') || 'all',
    priceCompare: params.get('priceCompare') || 'all',
    descriptionCompare: params.get('descriptionCompare') || 'all',
    belowKind: params.get('belowKind') || '',
    belowAmount: params.get('belowAmount') || '',
    category: params.get('category') || '',
  };
  if (params.get('keys') === '1') {
    const data = await listFilteredProductKeys(filters);
    return NextResponse.json(data);
  }
  if (params.get('live') === '1') {
    return NextResponse.json(await getProducts({ ...filters, page: params.get('page') || 1, limit: params.get('limit') || 20 }));
  }
  return progressResponse(request, PRODUCT_STEPS, (onProgress) => getProducts({
    ...filters,
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
    onProgress,
  }));
}
