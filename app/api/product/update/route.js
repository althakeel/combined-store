import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { updateProduct } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const body = await request.json().catch(() => ({}));
  try {
    const targets = Array.isArray(body.targets) && body.targets.length
      ? body.targets
      : [{ storeId: body.storeId, productId: body.productId }];
    const saved = [];
    const errors = [];
    for (const target of targets) {
      try {
        saved.push(await updateProduct(target.storeId, target.productId, body));
      } catch (error) {
        errors.push({
          storeId: target.storeId,
          error: error?.message || 'Could not save product',
        });
      }
    }
    if (!saved.length) {
      return NextResponse.json({ error: errors[0]?.error || 'Could not save product', errors }, { status: 400 });
    }
    return NextResponse.json({
      ok: errors.length === 0,
      product: saved[0],
      products: saved,
      errors,
    });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save product' }, { status: 400 });
  }
}
