import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getProducts } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const params = new URL(request.url).searchParams;
  const data = await getProducts({
    store: params.get('store') || 'all',
    q: params.get('q') || '',
    stock: params.get('stock') || 'all',
    published: params.get('published') || 'all',
    priceCompare: params.get('priceCompare') || 'all',
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
  });
  return NextResponse.json(data);
}
