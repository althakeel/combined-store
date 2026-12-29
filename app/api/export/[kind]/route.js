import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { EXPORTS } from '@/lib/catalogExport';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  const kind = new URL(request.url).pathname.split('/').filter(Boolean).pop();
  if (!Object.hasOwn(EXPORTS, kind)) return NextResponse.json({ error: 'Unknown export' }, { status: 404 });
  const target = EXPORTS[kind];
  const denied = await authorize(target.section);
  if (denied) return denied;
  try {
    const body = await request.json().catch(() => ({}));
    const filters = {};
    for (const [key, value] of Object.entries(body.filters || {})) filters[key] = String(value ?? '');
    const selected = Array.isArray(body.selected) ? body.selected : null;
    if (selected && !selected.length) throw new Error('Select at least one product to export.');
    const buffer = await target.build(filters, selected);
    const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10);
    const suffix = kind === 'compare' && !selected && filters.match && filters.match !== 'all'
      ? `-${filters.match.split(':')[0].replace(/[^a-z0-9]/gi, '')}` : '';
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${target.file}${selected ? '-selected' : suffix}-${day}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not create the Excel file' }, { status: 500 });
  }
}
