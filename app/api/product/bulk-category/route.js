import { NextResponse } from 'next/server';
import { authorize } from '@/lib/auth';
import { getProductsByKeys, listFilteredProducts } from '@/lib/queries';
import { bulkEditCategories, categoryTargets, listCategoryOptions } from '@/lib/bulkCategories';

export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await authorize('products');
  if (denied) return denied;
  try {
    return NextResponse.json({ categories: await listCategoryOptions() });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not load categories' }, { status: 500 });
  }
}

function collectTargets(rows, target) {
  const targets = new Map();
  const add = (storeId, productId) => {
    if (productId && (target === 'both' || target === storeId)) targets.set(`${storeId}:${productId}`, { storeId, productId });
  };
  for (const row of rows) {
    add(row.storeId, row.id);
    add(row.storeId === 'store1920' ? 'hamody' : 'store1920', row.otherStore?.id);
  }
  return [...targets.values()];
}

async function resolveTargets(body, target) {
  if (body.scope === 'category') return categoryTargets(body.sourceCategory, target);
  if (body.scope === 'filtered') {
    const filters = body.filters || {};
    const listed = await listFilteredProducts({
      store: filters.store || 'all',
      q: filters.q || '',
      stock: filters.stock || 'all',
      published: filters.published || 'all',
      priceCompare: filters.priceCompare || 'all',
      descriptionCompare: filters.descriptionCompare || 'all',
      belowKind: filters.belowKind || '',
      belowAmount: filters.belowAmount || '',
      category: filters.category || '',
    });
    if (listed.errors?.length) throw new Error('Could not load every product in this filter. Try again.');
    return collectTargets(listed.products, target);
  }
  if (body.scope !== 'selected') throw new Error('Choose which products to change');
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new Error('Select at least one product');
  return collectTargets(await getProductsByKeys(items), target);
}

export async function POST(request) {
  const denied = await authorize('products', 'edit');
  if (denied) return denied;
  const body = await request.json().catch(() => ({}));
  try {
    const preview = body.preview === true;
    if (!preview && body.confirm !== true) throw new Error('Confirm the category change first');
    if (!['both', 'store1920', 'hamody'].includes(body.target)) throw new Error('Choose which store to change');
    if (!Array.isArray(body.categories) || !body.categories.length) throw new Error('Choose at least one category');
    const targets = await resolveTargets(body, body.target);
    if (!targets.length) throw new Error('No store listing matched this action');
    if (targets.length > 25000) throw new Error('Too many products in one action');
    return NextResponse.json(await bulkEditCategories({
      targets,
      mode: body.mode,
      categories: body.categories,
      preview,
      expected: body.expected,
    }));
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Could not update categories' }, { status: 400 });
  }
}
