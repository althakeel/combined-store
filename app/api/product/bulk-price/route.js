import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getProductsByKeys, listFilteredProducts } from '@/lib/queries';
import { bulkUpdatePrices, nextBulkPrice } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

function collectTargets(rows, target) {
  const seen = new Set();
  const targets = [];
  for (const row of rows) {
    const add = (storeId, productId, price) => {
      const key = `${storeId}:${productId}`;
      if (!productId || seen.has(key)) return;
      seen.add(key);
      targets.push({ storeId, productId, price });
    };
    if (target === 'store1920' || target === 'hamody') {
      if (row.storeId === target) add(row.storeId, row.id, row.price);
      else if (row.otherStore?.id) add(target, row.otherStore.id, row.otherStore.price);
      continue;
    }
    if (target === 'row' || target === 'both') add(row.storeId, row.id, row.price);
    if (target === 'other' || target === 'both') {
      if (row.otherStore?.id) {
        const otherId = row.storeId === 'store1920' ? 'hamody' : 'store1920';
        add(otherId, row.otherStore.id, row.otherStore.price);
      }
    }
  }
  return targets;
}

export async function POST(request) {
  const denied = await authorize('products', 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const scope = body.scope === 'filtered' ? 'filtered' : 'selected';
    const target = ['row', 'other', 'both', 'store1920', 'hamody'].includes(body.target) ? body.target : 'row';
    const mode = ['set', 'increase', 'decrease'].includes(body.mode) ? body.mode : '';
    const unit = body.unit === 'percent' ? 'percent' : 'amount';
    const value = Number(body.value);
    if (!mode) throw new Error('Choose how to change the price');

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
    if (!targets.length) throw new Error('No store listing matched this price change');

    const preview = body.preview === true;
    const updates = targets.map((item) => ({
      storeId: item.storeId,
      productId: item.productId,
      from: item.price,
      price: nextBulkPrice(item.price, { mode, unit, value }),
    }));

    if (preview) {
      return NextResponse.json({
        ok: true,
        count: updates.length,
        samples: updates.slice(0, 4),
      });
    }

    const result = await bulkUpdatePrices(updates);
    return NextResponse.json({ ...result, count: updates.length });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not change prices' }, { status: 400 });
  }
}
