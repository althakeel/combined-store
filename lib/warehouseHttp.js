import { NextResponse } from 'next/server';
import { requireWarehouseAuth, unauthorizedBody } from '@/lib/warehouseAuth';

export function warehouseJson(body, status = 200) {
  return NextResponse.json(body, { status });
}

export async function withWarehouseAuth(request, options, handler) {
  try {
    const context = await requireWarehouseAuth(request, options);
    return await handler(context);
  } catch (error) {
    if (error?.status === 401) return warehouseJson(unauthorizedBody(), 401);
    console.error('[warehouse api]', error);
    return warehouseJson({ error: error?.message || 'Request failed' }, error?.status || 500);
  }
}

export function readLookup(searchParams) {
  return String(
    searchParams.get('q')
    || searchParams.get('awb')
    || searchParams.get('tracking')
    || searchParams.get('order')
    || searchParams.get('orderId')
    || '',
  ).trim();
}

export function bodyLookup(body = {}) {
  return String(body?.q || body?.awb || body?.tracking || body?.orderId || body?.order || body?.scan || '').trim();
}

export function liveFlag(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes'].includes(String(value).toLowerCase());
}
