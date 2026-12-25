import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getProductDetail } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const params = new URL(request.url).searchParams;
  try {
    const product = await getProductDetail(params.get('store') || '', params.get('id') || '');
    if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    return NextResponse.json(product);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load product' }, { status: 400 });
  }
}
