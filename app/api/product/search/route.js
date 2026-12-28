import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { searchStoreProducts } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  const denied = await authorize(['products', 'compare']);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  try {
    const products = await searchStoreProducts(
      params.get('store') || '',
      params.get('q') || '',
      params.get('exclude') || '',
    );
    return NextResponse.json({ products });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not search products' }, { status: 400 });
  }
}
