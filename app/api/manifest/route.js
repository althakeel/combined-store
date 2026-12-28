import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { buildManifestWorkbook, getManifest, getOrdersManifest } from '@/lib/manifest';
import { dubaiInput } from '@/lib/manifestRange';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  const denied = await authorize(['manifest', 'orders']);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  try {
    return NextResponse.json(await getManifest({
      store: params.get('store'),
      courier: params.get('courier'),
      from: params.get('from'),
      to: params.get('to'),
    }));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load the manifest' }, { status: 400 });
  }
}

export async function POST(request) {
  const denied = await authorize(['manifest', 'orders']);
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const selected = Array.isArray(body.orders);
    const manifest = selected ? await getOrdersManifest(body.orders) : await getManifest(body);
    const keys = !selected && Array.isArray(body.keys) && body.keys.length ? new Set(body.keys.map(String)) : null;
    const orders = keys ? manifest.orders.filter((order) => keys.has(order.key)) : manifest.orders;
    if (!orders.length) return NextResponse.json({ error: 'No sent orders to export.' }, { status: 400 });
    const layout = body.layout === 'pickup' ? 'pickup' : 'warehouse';
    const buffer = await buildManifestWorkbook(orders, { layout, from: manifest.from, to: manifest.to });
    const courier = selected ? manifest.courier : body.courier && body.courier !== 'all' ? String(body.courier).replace(/\W/g, '') : 'all';
    const day = selected ? dubaiInput(manifest.from).slice(0, 10) : String(body.from).slice(0, 10);
    const fileName = `${layout === 'pickup' ? 'pickup-' : ''}manifest-${courier}-${day}-${orders.length}-orders.xlsx`;
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not create the manifest' }, { status: 400 });
  }
}
