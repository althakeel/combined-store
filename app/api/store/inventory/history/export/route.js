import { NextResponse } from 'next/server';
import { exportInventoryHistory } from '@/lib/warehouseInventory';
import { withWarehouseAuth } from '@/lib/warehouseHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  return withWarehouseAuth(request, { sellerOnly: true }, async (context) => {
    const { searchParams } = new URL(request.url);
    const csv = await exportInventoryHistory({
      storeId: context.storeId,
      mongoStoreId: context.mongoStoreId,
      todayOnly: searchParams.get('todayOnly') === 'true',
      fromDate: searchParams.get('fromDate') || '',
      toDate: searchParams.get('toDate') || '',
      q: searchParams.get('q') || '',
      productId: searchParams.get('productId') || '',
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="inventory-history.csv"',
      },
    });
  });
}
