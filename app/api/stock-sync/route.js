import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { stockSyncStatus } from '@/lib/crossStoreStock';
import { startStockSync } from '@/lib/stockSyncWatcher';

export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await authorize(['products', 'compare', 'inventory']);
  if (denied) return denied;
  startStockSync();
  return NextResponse.json(stockSyncStatus(), { headers: { 'Cache-Control': 'no-store' } });
}
