import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { applyArabicTranslations } from '@/lib/productArabic';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.confirm !== true) {
      return NextResponse.json({ error: 'Confirm the Arabic translation first' }, { status: 400 });
    }
    const targets = Array.isArray(body.targets) && body.targets.length
      ? body.targets
      : [{ storeId: body.storeId, productId: body.productId }];
    if (targets.length > 2) {
      return NextResponse.json({ error: 'Translate one product at a time' }, { status: 400 });
    }
    const result = await applyArabicTranslations(targets, {
      onlyMissing: body.onlyMissing !== false,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not translate to Arabic' }, { status: 400 });
  }
}
