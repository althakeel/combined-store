import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { INVENTORY_STEPS, progressResponse } from '@/lib/loadProgress';
import { buildInventoryWorkbook, bulkUpdateStock, getInventory, getInventoryHistory, readStockSheet, saveInventoryItem } from '@/lib/inventory';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const supplierList = params.supplier && !params.view && !params.format && params.refresh !== '1';
  const denied = await authorize(supplierList ? ['inventory', 'suppliers'] : 'inventory');
  if (denied) return denied;
  try {
    if (params.view === 'history') return NextResponse.json(await getInventoryHistory(params));
    if (params.format === 'xlsx') {
      const buffer = await buildInventoryWorkbook(params);
      const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
      return new Response(buffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="inventory-${day}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return await progressResponse(request, INVENTORY_STEPS, (onProgress) => getInventory(params, onProgress));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load inventory' }, { status: 500 });
  }
}

export async function POST(request) {
  const denied = await authorize('inventory', 'edit');
  if (denied) return denied;
  try {
    if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
      const form = await request.formData();
      return NextResponse.json({ lines: await readStockSheet(form.get('file')) });
    }
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== true) return NextResponse.json({ error: 'Confirm the inventory change first.' }, { status: 400 });
    if (body.action === 'bulk') return NextResponse.json(await bulkUpdateStock(body));
    return NextResponse.json(await saveInventoryItem(body));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save inventory' }, { status: 400 });
  }
}
