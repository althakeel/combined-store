import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { createProducts } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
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
