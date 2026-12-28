import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { SUPPLIER_STEPS, progressResponse } from '@/lib/loadProgress';
import { buildSuppliersWorkbook, getSuppliers, saveSupplier } from '@/lib/suppliers';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const denied = await authorize('suppliers');
  if (denied) return denied;
  const params = Object.fromEntries(new URL(request.url).searchParams);
  try {
    if (params.format === 'xlsx') {
      const buffer = await buildSuppliersWorkbook();
      const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
      return new Response(buffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="suppliers-${day}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return await progressResponse(request, SUPPLIER_STEPS, (onProgress) => getSuppliers(params, onProgress));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load suppliers' }, { status: 500 });
  }
}

export async function POST(request) {
  const denied = await authorize('suppliers', 'edit');
  if (denied) return denied;
  try {
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== true) return NextResponse.json({ error: 'Confirm the supplier change first.' }, { status: 400 });
    return NextResponse.json(await saveSupplier(body));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not save supplier' }, { status: 400 });
  }
}
