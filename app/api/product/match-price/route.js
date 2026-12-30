import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getProductsByKeys, listFilteredProducts } from '@/lib/queries';
import { matchStorePrices } from '@/lib/productWrite';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const denied = await authorize(['products', 'compare'], 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const sourceStore = body.sourceStore === 'hamody' ? 'hamody' : body.sourceStore === 'store1920' ? 'store1920' : '';
    if (!sourceStore) throw new Error('Choose which store price to keep');
    const preview = body.preview === true;
    if (!preview && body.confirm !== true) throw new Error('Confirm the price match before changing products');

    const scope = body.scope === 'filtered' ? 'filtered' : 'selected';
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

    const result = await matchStorePrices(rows, sourceStore, { preview });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not match prices' }, { status: 400 });
  }
}
