import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getOverview } from '@/lib/queries';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const store = new URL(request.url).searchParams.get('store') || 'all';
  const data = await getOverview(store);
  return NextResponse.json(data);
}
