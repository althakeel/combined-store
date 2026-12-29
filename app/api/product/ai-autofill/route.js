import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { autofillFromImage } from '@/lib/productAiAutofill';
import { applyProductAutofill } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.confirm === true) {
      const result = await applyProductAutofill(body?.targets || [], {
        additionalContext: body?.additionalContext || '',
      });
      return NextResponse.json(result);
    }

    const autofill = await autofillFromImage({
      imageUrl: body?.imageUrl || '',
      imageUrls: Array.isArray(body?.imageUrls) ? body.imageUrls : [],
      additionalContext: body?.additionalContext || '',
      includeArabic: body?.includeArabic !== false,
      categoryNames: Array.isArray(body?.categoryNames) ? body.categoryNames : [],
    });
    return NextResponse.json(autofill);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'AI auto-fill failed' }, { status: 400 });
  }
}
