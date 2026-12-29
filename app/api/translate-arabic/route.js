import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { translateFieldsToArabic, translateToUaeArabic } from '@/lib/translateArabic';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.fields && typeof body.fields === 'object' && !Array.isArray(body.fields)) {
      return NextResponse.json({ translations: await translateFieldsToArabic(body.fields) });
    }
    const arabic = await translateToUaeArabic(body?.text || '', body?.kind || 'description');
    return NextResponse.json({ arabic });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not translate to Arabic' }, { status: 400 });
  }
}
