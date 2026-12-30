import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { updateProduct } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const targets = Array.isArray(body.targets) && body.targets.length
      ? body.targets
      : [{ storeId: body.storeId, productId: body.productId }];
    const saved = [];
    const errors = [];
    for (const target of targets) {
      try {
        const patch = target.patch && typeof target.patch === 'object' ? { ...body, ...target.patch, targets: body.targets } : body;
        saved.push(await updateProduct(target.storeId, target.productId, patch));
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
