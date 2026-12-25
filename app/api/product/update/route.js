import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { updateProduct } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const body = await request.json().catch(() => ({}));
  try {
    const product = await updateProduct(body.storeId, body.productId, body);
    return NextResponse.json({ ok: true, product });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save product' }, { status: 400 });
  }
}
