import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { buildManifestWorkbook, getManifest } from '@/lib/manifest';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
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
  if (!(await isAuthenticated())) return unauthorized();
  const body = await request.json().catch(() => ({}));
  try {
    const manifest = await getManifest(body);
    const keys = Array.isArray(body.keys) && body.keys.length ? new Set(body.keys.map(String)) : null;
    const orders = keys ? manifest.orders.filter((order) => keys.has(order.key)) : manifest.orders;
    if (!orders.length) return NextResponse.json({ error: 'No sent orders to export.' }, { status: 400 });
    const layout = body.layout === 'pickup' ? 'pickup' : 'warehouse';
    const buffer = await buildManifestWorkbook(orders, { layout, from: manifest.from, to: manifest.to });
    const courier = body.courier && body.courier !== 'all' ? String(body.courier).replace(/\W/g, '') : 'all';
    const fileName = `${layout === 'pickup' ? 'pickup-' : ''}manifest-${courier}-${String(body.from).slice(0, 10)}-${orders.length}-orders.xlsx`;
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
