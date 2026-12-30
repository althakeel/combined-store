import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getProductsByKeys, listFilteredProducts } from '@/lib/queries';
import { bulkDraftProducts } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

function collectTargets(rows, target) {
  const seen = new Set();
  const targets = [];
  for (const row of rows) {
    const add = (storeId, productId) => {
      const key = `${storeId}:${productId}`;
      if (!productId || seen.has(key)) return;
      seen.add(key);
      targets.push({ storeId, productId });
    };
    if (target === 'store1920' || target === 'hamody') {
      if (row.storeId === target) add(row.storeId, row.id);
      else if (row.otherStore?.id) add(target, row.otherStore.id);
      continue;
    }
    if (target === 'row' || target === 'both') add(row.storeId, row.id);
    if (target === 'other' || target === 'both') {
      if (row.otherStore?.id) {
        const otherId = row.storeId === 'store1920' ? 'hamody' : 'store1920';
        add(otherId, row.otherStore.id);
      }
    }
  }
  return targets;
}

export async function POST(request) {
  const denied = await authorize('products', 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  if (body.action === 'delete') {
    return NextResponse.json({ error: 'Deleting is disabled on this dashboard.' }, { status: 403 });
  }
  try {
    const action = body.action === 'draft' ? 'draft' : '';
    if (!action) throw new Error('Choose an action');
    if (body.confirm !== true) throw new Error('Confirm the draft before unpublishing products');

    const scope = body.scope === 'filtered' ? 'filtered' : 'selected';
    const target = ['row', 'other', 'both', 'store1920', 'hamody'].includes(body.target) ? body.target : 'row';

    let rows = [];
    if (scope === 'filtered') {
      const listed = await listFilteredProducts({
        store: body.filters?.store || 'all',
        q: body.filters?.q || '',
        stock: body.filters?.stock || 'all',
        published: body.filters?.published || 'all',
        priceCompare: body.filters?.priceCompare || 'all',
        descriptionCompare: body.filters?.descriptionCompare || 'all',
        belowKind: body.filters?.belowKind || '',
        belowAmount: body.filters?.belowAmount || '',
        category: body.filters?.category || '',
      });
      rows = listed.products;
    } else {
      const selected = Array.isArray(body.items) ? body.items : [];
      if (!selected.length) throw new Error('Select at least one product');
      rows = await getProductsByKeys(selected);
      if (!rows.length) throw new Error('Selected products were not found');
    }

    const targets = collectTargets(rows, target);
    if (!targets.length) throw new Error('No store listing matched this action');
    if (targets.length > 25000) throw new Error('Too many products in one action');

    const result = await bulkDraftProducts(targets);
    return NextResponse.json({ ...result, count: targets.length, action });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not update products' }, { status: 400 });
  }
}
