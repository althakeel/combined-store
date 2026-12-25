import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { translateToUaeArabic } from '@/lib/translateArabic';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const body = await request.json().catch(() => ({}));
  try {
    const arabic = await translateToUaeArabic(body?.text || '', body?.kind || 'description');
    return NextResponse.json({ arabic });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not translate to Arabic' }, { status: 400 });
  }
}
