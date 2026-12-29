import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS } from '@/lib/stores';
import { invalidateCompareCache } from '@/lib/compareCache';

export const NO_CATEGORY = '__none__';

export function withCategoryFilter(query, filter) {
  if (!filter) return query;
  return { $and: [...(query.$and || (Object.keys(query).length ? [query] : [])), filter] };
}
const MODES = ['add', 'replace', 'remove'];
const TREE_TTL = 60 * 1000;
const trees = globalThis.__hubCategoryTrees || (globalThis.__hubCategoryTrees = {});

const idOf = (value) => String(value?._id || value || '').trim();
const keyOf = (row) => String(row?.name || row?.slug || '').trim().toLowerCase().replace(/\s+/g, ' ');

function buildTree(rows) {
  const byId = new Map();
  const byKey = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const node = {
      id: String(row._id),
      key,
      name: String(row.name || row.slug).trim(),
      parentId: idOf(row.parentId),
      active: row.isActive !== false,
      children: [],
    };
    byId.set(node.id, node);
    if (!byKey.has(key)) byKey.set(key, node);
  }
  for (const node of byId.values()) byId.get(node.parentId)?.children.push(node);
  return { byId, byKey };
}

async function loadTree(storeId, fresh = false) {
  const cached = trees[storeId];
  if (!fresh && cached && Date.now() - cached.at < TREE_TTL) return cached.tree;
  const db = await getStoreDb(storeId);
  const rows = await db.collection('categories').find({}).project({ name: 1, slug: 1, parentId: 1, isActive: 1 }).toArray();
  const tree = buildTree(rows);
  trees[storeId] = { at: Date.now(), tree };
  return tree;
}

function ancestors(tree, node) {
  const out = [];
  const seen = new Set([node.id]);
  let parent = tree.byId.get(node.parentId);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    out.unshift(parent);
    parent = tree.byId.get(parent.parentId);
  }
  return out;
}

function subtree(node) {
  const ids = new Set();
  const walk = (current) => {
    if (ids.has(current.id)) return;
    ids.add(current.id);
    current.children.forEach(walk);
  };
  walk(node);
  return [...ids];
}

function withParents(tree, nodes) {
  const ids = [];
  for (const node of nodes) {
    for (const item of [...ancestors(tree, node), node]) if (!ids.includes(item.id)) ids.push(item.id);
  }
  return ids;
}

function productCategoryIds(product) {
  return [...new Set([...(Array.isArray(product.categories) ? product.categories : []), product.category].map(idOf).filter(Boolean))];
}

// The most specific categories a product sits in.
function leafNodes(tree, ids) {
  const nodes = ids.map((id) => tree.byId.get(id)).filter(Boolean);
  const parents = new Set(nodes.flatMap((node) => ancestors(tree, node).map((parent) => parent.id)));
  return nodes.filter((node) => !parents.has(node.id));
}

export async function listCategoryOptions() {
  const loaded = await Promise.allSettled(STORE_IDS.map((storeId) => loadTree(storeId)));
  const merged = new Map();
  loaded.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    const tree = result.value;
    for (const node of tree.byKey.values()) {
      const entry = merged.get(node.key) || {
        value: node.key,
        label: node.name,
        path: ancestors(tree, node).map((parent) => parent.name).join(' › '),
        stores: [],
        active: false,
      };
      entry.stores.push(STORE_IDS[index]);
      entry.active = entry.active || node.active;
      merged.set(node.key, entry);
    }
  });
  if (!merged.size && loaded.every((result) => result.status === 'rejected')) throw new Error('Could not load categories');
  return [...merged.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function categoryFilterValue(value) {
  const key = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return key === 'all' ? '' : key;
}

export async function categoryFilter(storeId, value) {
  const key = categoryFilterValue(value);
  if (!key) return null;
  if (key === NO_CATEGORY) {
    return { $and: [{ category: { $in: [null, ''] } }, { 'categories.0': { $exists: false } }] };
  }
  const node = (await loadTree(storeId)).byKey.get(key);
  const ids = node ? subtree(node) : [];
  return { $or: [{ category: { $in: ids } }, { categories: { $in: ids } }] };
}

export async function categoryProductIds(storeId, value) {
  const filter = await categoryFilter(storeId, value);
  if (!filter) return null;
  const db = await getStoreDb(storeId);
  const rows = await db.collection('products').find(filter, { batchSize: 10000 }).project({ _id: 1 }).toArray();
  return new Set(rows.map((row) => String(row._id)));
}

export async function attachCategoryNames(products) {
  const grouped = {};
  for (const product of products) {
    if (STORES[product.storeId] && ObjectId.isValid(product.id)) (grouped[product.storeId] ||= []).push(new ObjectId(product.id));
  }
  const names = {};
  await Promise.all(Object.entries(grouped).map(async ([storeId, ids]) => {
    try {
      const [db, tree] = await Promise.all([getStoreDb(storeId), loadTree(storeId)]);
      const docs = await db.collection('products').find({ _id: { $in: ids } }).project({ category: 1, categories: 1 }).toArray();
      for (const doc of docs) names[`${storeId}:${doc._id}`] = leafNodes(tree, productCategoryIds(doc)).map((node) => node.name);
    } catch {
      // The list still works without category names.
    }
  }));
  return products.map((product) => {
    const found = names[`${product.storeId}:${product.id}`];
    return found ? { ...product, categoryNames: found } : product;
  });
}

export async function categoryLabeler(storeId) {
  const tree = await loadTree(storeId);
  return (product) => leafNodes(tree, productCategoryIds(product)).map((node) => node.name).join(', ');
}

export function nextCategories(tree, product, mode, nodes) {
  const current = productCategoryIds(product);
  const primary = idOf(product.category);
  const chosen = withParents(tree, nodes);
  let ids;
  let category;
  if (mode === 'replace') {
    ids = chosen;
    category = nodes[0].id;
  } else if (mode === 'add') {
    ids = [...new Set([...current, ...chosen])];
    category = tree.byId.has(primary) ? primary : nodes[0].id;
  } else {
    const drop = new Set(nodes.flatMap(subtree));
    if (!current.some((id) => drop.has(id))) return { ids: current, category: primary, changed: false };
    ids = current.filter((id) => !drop.has(id));
    if (!ids.length) return { empty: true };
    category = ids.includes(primary) ? primary : (leafNodes(tree, ids)[0]?.id || ids[0]);
  }
  const changed = category !== primary || ids.length !== current.length || ids.some((id) => !current.includes(id));
  return { ids, category, changed };
}

export async function categoryTargets(value, target) {
  const key = categoryFilterValue(value);
  if (!key) throw new Error('Choose which category to edit');
  const storeIds = STORES[target] ? [target] : STORE_IDS;
  const targets = [];
  for (const storeId of storeIds) {
    for (const productId of await categoryProductIds(storeId, key)) targets.push({ storeId, productId });
  }
  return targets;
}

export async function bulkEditCategories({ targets, mode, categories, preview, expected }) {
  if (!MODES.includes(mode)) throw new Error('Choose how to change categories');
  const keys = [...new Set((Array.isArray(categories) ? categories : []).map((key) => String(key || '').trim().toLowerCase()).filter(Boolean))];
  if (!keys.length) throw new Error('Choose at least one category');
  if (keys.length > 20) throw new Error('Choose up to 20 categories at a time');

  const grouped = {};
  for (const { storeId, productId } of targets) {
    if (STORES[storeId] && ObjectId.isValid(productId)) (grouped[storeId] ||= []).push(new ObjectId(productId));
  }
  const loaded = Object.fromEntries(await Promise.all(STORE_IDS.map(async (storeId) => [storeId, await loadTree(storeId, true)])));
  const nameOf = (key) => STORE_IDS.map((storeId) => loaded[storeId].byKey.get(key)?.name).find(Boolean);
  if (keys.some((key) => !nameOf(key))) throw new Error('One of those categories no longer exists');

  const result = { changed: 0, unchanged: 0, skipped: 0, warnings: [], samples: [], byStore: {} };
  const plans = [];
  for (const [storeId, ids] of Object.entries(grouped)) {
    const tree = loaded[storeId];
    const missing = keys.filter((key) => !tree.byKey.has(key));
    const nodes = keys.map((key) => tree.byKey.get(key)).filter(Boolean);
    if (missing.length && mode !== 'remove') {
      result.skipped += ids.length;
      result.warnings.push(`${ids.length} ${STORES[storeId].name} listings skipped: ${missing.map(nameOf).join(', ')} ${missing.length === 1 ? 'does' : 'do'} not exist there.`);
      continue;
    }
    const db = await getStoreDb(storeId);
    const docs = await db.collection('products').find({ _id: { $in: ids } }, { batchSize: 5000 })
      .project({ name: 1, sku: 1, category: 1, categories: 1 }).toArray();
    const ops = [];
    let emptied = 0;
    const now = new Date();
    for (const doc of docs) {
      const next = nextCategories(tree, doc, mode, nodes);
      if (next.empty) { emptied += 1; continue; }
      if (!next.changed) { result.unchanged += 1; continue; }
      const unchangedSince = { _id: doc._id, category: doc.category ?? null, categories: doc.categories ?? { $exists: false } };
      ops.push({ updateOne: { filter: unchangedSince, update: { $set: { category: next.category, categories: next.ids, updatedAt: now } } } });
      if (result.samples.filter((sample) => sample.storeId === storeId).length < 3) {
        const label = (list) => leafNodes(tree, list).map((node) => node.name).join(', ') || 'No category';
        result.samples.push({ storeId, id: String(doc._id), name: doc.name || doc.sku || '', from: label(productCategoryIds(doc)), to: label(next.ids) });
      }
    }
    if (emptied) {
      result.skipped += emptied;
      result.warnings.push(`${emptied} ${STORES[storeId].name} listings skipped because they would have no category left. Use Replace instead.`);
    }
    result.byStore[storeId] = ops.length;
    result.changed += ops.length;
    plans.push({ db, ops });
  }

  if (preview) return result;
  if (!result.changed) throw new Error(result.warnings[0] || 'These products already have that category setup');
  if (Number(expected) !== result.changed) throw new Error('The matching products changed. Review the update again.');
  let written = 0;
  try {
    for (const { db, ops } of plans) {
      for (let i = 0; i < ops.length; i += 1000) {
        const outcome = await db.collection('products').bulkWrite(ops.slice(i, i + 1000), { ordered: false });
        written += outcome.matchedCount;
      }
    }
    if (written < result.changed) {
      result.skipped += result.changed - written;
      result.warnings.push(`${result.changed - written} listings were edited by someone else and were skipped.`);
      result.changed = written;
    }
  } finally {
    invalidateCompareCache();
  }
  return result;
}
