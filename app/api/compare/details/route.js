import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { mergeProductDetails, previewProductDetails } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  const denied = await authorize(['compare', 'products'], body.preview === true ? undefined : 'edit');
  if (denied) return denied;
  try {
    if (body.preview === true) return NextResponse.json(await previewProductDetails(body.item));
    if (body.confirm !== true) throw new Error('Confirm the details merge before changing products');
    return NextResponse.json(await mergeProductDetails({
      items: body.items,
      sourceStore: body.sourceStore,
      groups: body.groups,
      mode: body.mode,
    }));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not merge product details' }, { status: 400 });
  }
}
