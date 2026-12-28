import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { translateToUaeArabic } from '@/lib/translateArabic';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const arabic = await translateToUaeArabic(body?.text || '', body?.kind || 'description');
    return NextResponse.json({ arabic });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not translate to Arabic' }, { status: 400 });
  }
}
