import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { deleteProducts } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const body = await request.json().catch(() => ({}));
  if (body.confirm !== true) {
    return NextResponse.json({ error: 'Confirm the delete before removing a product' }, { status: 400 });
  }
  try {
    const targets = Array.isArray(body.targets) && body.targets.length
      ? body.targets
      : [{ storeId: body.storeId, productId: body.productId }];
    const result = await deleteProducts(targets);
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not delete product' }, { status: 400 });
  }
}
