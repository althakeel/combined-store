import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getCostHistory, getProductCosts, readCostSheet, saveProductCosts } from '@/lib/productCost';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const params = Object.fromEntries(new URL(request.url).searchParams);
  try {
    if (params.view === 'history') return NextResponse.json(await getCostHistory(params));
    return NextResponse.json(await getProductCosts({ ...params, refresh: params.refresh === '1' }));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load product costs' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!(await isAuthenticated())) return unauthorized();
  try {
    if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
      const form = await request.formData();
      return NextResponse.json({ lines: await readCostSheet(form.get('file')) });
    }
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== true) return NextResponse.json({ error: 'Confirm the cost change first.' }, { status: 400 });
    return NextResponse.json(await saveProductCosts(body));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save product cost' }, { status: 400 });
  }
}
