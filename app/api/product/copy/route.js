import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { copyProductToStore, copyProductsToStore, listSendCandidates } from '@/lib/productWrite';
import { otherStoreId } from '@/lib/copyOptions';

export const dynamic = 'force-dynamic';

function storesFromBody(body) {
  const fromStore = body.fromStore || body.filters?.store;
  const resolvedFrom = fromStore === 'store1920' || fromStore === 'hamody' ? fromStore : '';
  const toStore = body.toStore || (resolvedFrom ? otherStoreId(resolvedFrom) : '');
  return { fromStore: resolvedFrom, toStore };
}

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const { fromStore, toStore } = storesFromBody(body);
    const listing = body.list === true || body.preview === true;

    if (listing || body.scope === 'filtered' || body.scope === 'all' || body.scope === 'missing' || Array.isArray(body.items)) {
      const scope = body.scope === 'one'
        ? 'one'
        : body.scope === 'selected' || Array.isArray(body.items)
          ? 'selected'
          : body.scope === 'all'
            ? 'all'
            : 'missing';
      const listed = await listSendCandidates({
        fromStore: fromStore || body.items?.[0]?.fromStore,
        toStore: toStore || body.items?.[0]?.toStore,
        scope,
        sku: body.sku,
        items: body.items,
        filters: body.filters || {},
        offset: body.offset,
        limit: body.limit || 200,
      });
      if (listing) {
        return NextResponse.json({
          ok: true,
          count: listed.count,
          alreadyOnTarget: listed.alreadyOnTarget,
          items: listed.items.slice(0, 4),
          batch: listed.items,
        });
      }
      const result = await copyProductsToStore({
        items: Array.isArray(body.items) && body.items.length ? body.items : listed.items,
        priceRule: body.priceRule,
        copyOptions: body.copyOptions,
      });
      return NextResponse.json(result);
    }

    const result = await copyProductToStore({
      sku: body.sku,
      fromStore: body.fromStore,
      toStore: body.toStore,
      priceRule: body.priceRule,
      copyOptions: body.copyOptions,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not copy product' }, { status: 400 });
  }
}
