import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  return NextResponse.json({ error: 'Deleting is disabled on this dashboard.' }, { status: 403 });
}
