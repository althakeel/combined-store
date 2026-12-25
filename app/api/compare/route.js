import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { getCompare } from '@/lib/queries';
import { syncSharedStock } from '@/lib/crossStoreStock';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  try {
    await syncSharedStock();
  } catch (error) {
    console.error('Cross-store stock sync failed', error);
  }
  const params = new URL(request.url).searchParams;
  const data = await getCompare({
    q: params.get('q') || '',
    match: params.get('match') || 'all',
    page: params.get('page') || 1,
    limit: params.get('limit') || 20,
    refresh: params.get('refresh') || '',
  });
  return NextResponse.json(data);
}
