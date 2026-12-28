import { NextResponse } from 'next/server';
import { isAuthenticated, unauthorized } from '@/lib/auth';
import { buildReportWorkbook, getReport } from '@/lib/reports';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request) {
  if (!(await isAuthenticated())) return unauthorized();
  const params = Object.fromEntries(new URL(request.url).searchParams);
  try {
    if (params.format === 'xlsx') {
      const buffer = await buildReportWorkbook(params);
      const type = ['orders', 'products'].includes(params.type) ? params.type : 'sales';
      const store = ['store1920', 'hamody'].includes(params.store) ? params.store : 'all';
      const fileName = `${type}-report-${store}-${String(params.from).slice(0, 10)}-to-${String(params.to).slice(0, 10)}.xlsx`;
      return new Response(buffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json(await getReport({ ...params, refresh: params.refresh === '1' }));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load the report' }, { status: 400 });
  }
}
