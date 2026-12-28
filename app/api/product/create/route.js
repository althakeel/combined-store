import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { createProducts } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const stores = Array.isArray(body.stores) && body.stores.length
      ? body.stores
      : [body.storeId];
    const result = await createProducts(stores, body);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not add product' }, { status: 400 });
  }
}
