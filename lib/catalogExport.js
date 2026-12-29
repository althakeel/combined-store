import ExcelJS from 'exceljs';
import { ObjectId } from 'mongodb';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS } from '@/lib/stores';
import { getCompare, getProductsByKeys, listFilteredProducts } from '@/lib/queries';
import { getProductCosts, suppliers } from '@/lib/productCost';
import { categoryLabeler } from '@/lib/bulkCategories';
import { detailLabel } from '@/lib/detailGroups';

const text = (value) => String(value ?? '').trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const round = (value) => Math.round(value * 100) / 100;
const status = (published) => (published === false ? 'Unpublished' : 'Published');
const otherOf = (storeId) => (storeId === 'store1920' ? 'hamody' : 'store1920');

const PROJECTION = {
  name: 1, sku: 1, slug: 1, brand: 1, price: 1, AED: 1, stockQuantity: 1, published: 1,
  category: 1, categories: 1, supplierName: 1, supplierNames: 1,
};

async function loadListings(pairs) {
  const found = {};
  await Promise.all(STORE_IDS.map(async (storeId) => {
    found[storeId] = new Map();
    const ids = [...new Set(pairs.map((pair) => pair[storeId]).filter((id) => id && ObjectId.isValid(id)))];
    if (!ids.length) return;
    const [db, label] = await Promise.all([getStoreDb(storeId), categoryLabeler(storeId)]);
    const docs = await db.collection('products')
      .find(ids.length > 3000 ? {} : { _id: { $in: ids.map((id) => new ObjectId(id)) } }, { batchSize: 10000 })
      .project(PROJECTION).toArray();
    for (const doc of docs) {
      found[storeId].set(String(doc._id), {
        name: text(doc.name),
        sku: text(doc.sku),
        brand: text(doc.brand),
        category: label(doc),
        supplier: suppliers(doc).join(', '),
        price: num(doc.price),
        regular: num(doc.AED) || null,
        stock: num(doc.stockQuantity),
        status: status(doc.published),
        url: doc.slug ? `${STORES[storeId].siteUrl}/product/${doc.slug}` : '',
      });
    }
  }));
  return found;
}

function checkErrors(errors) {
  const failed = (errors || []).find((item) => STORES[item.storeId]);
  if (failed) throw new Error(`Could not load ${STORES[failed.storeId].name} products. Try again.`);
}

async function workbook(name, columns, rows) {
  if (!rows.length) throw new Error('There is nothing to export.');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1, xSplit: 1 }] });
  sheet.columns = columns.map(([header, width, numFmt]) => ({ header, width, ...(numFmt ? { style: { numFmt } } : {}) }));
  sheet.getRow(1).font = { bold: true };
  sheet.addRows(rows);
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return book.xlsx.writeBuffer();
}

const MONEY = '#,##0.00';
const BASE = [['SKU', 18], ['Product', 50], ['Brand', 18], ['Category', 28], ['Supplier', 22]];
const perStore = (fields) => STORE_IDS.flatMap((id) => fields.map(([label, width, fmt]) => [`${STORES[id].name} ${label}`, width, fmt]));
const SIDE = [['price (AED)', 20, MONEY], ['regular price (AED)', 26, MONEY], ['stock', 16], ['status', 18]];
const sideCells = (side) => (side ? [side.price, side.regular, side.stock, side.status] : [null, null, null, 'Not listed']);
const LINKS = perStore([['link', 40]]);
const links = (pair) => STORE_IDS.map((id) => pair[id]?.url || '');

function baseCells(pair, sku, name) {
  const a = pair.store1920;
  const b = pair.hamody;
  const pick = (key) => a?.[key] || b?.[key] || '';
  return [text(sku) || pick('sku'), name || pick('name'), pick('brand'), pick('category'), pick('supplier')];
}

async function exportProducts(filters, selected) {
  let rows;
  if (selected) rows = await getProductsByKeys(selected);
  else {
    const listed = await listFilteredProducts(filters);
    checkErrors(listed.errors);
    rows = listed.products;
  }
  const ids = rows.map((row) => ({ [row.storeId]: row.id, [otherOf(row.storeId)]: row.otherStore?.id }));
  const found = await loadListings(ids);
  const out = [];
  for (const pairIds of ids) {
    const pair = Object.fromEntries(STORE_IDS.map((id) => [id, found[id].get(pairIds[id])]));
    if (!pair.store1920 && !pair.hamody) continue;
    const diff = pair.store1920 && pair.hamody ? round(pair.hamody.price - pair.store1920.price) : null;
    out.push([...baseCells(pair), ...STORE_IDS.flatMap((id) => sideCells(pair[id])), diff, ...links(pair)]);
  }
  return workbook('Products', [...BASE, ...perStore(SIDE), ['Hamody − Store1920 (AED)', 26, MONEY], ...LINKS], out);
}

async function exportCompare(filters, selected) {
  const result = await getCompare(selected ? { all: true } : { q: filters.q, match: filters.match, all: true });
  checkErrors(result.errors);
  const wanted = selected ? new Set(selected.map(String)) : null;
  const rows = wanted ? result.rows.filter((row) => wanted.has(row.sku)) : result.rows;
  const found = await loadListings(rows.map((row) => ({ store1920: row.store1920?.id, hamody: row.hamody?.id })));
  const out = rows.map((row) => {
    // Keep the prices and stock the filter was based on.
    const pair = Object.fromEntries(STORE_IDS.map((id) => {
      const side = row[id];
      if (!side) return [id, null];
      return [id, { ...found[id].get(side.id), name: side.name, brand: side.brand, price: side.price, regular: side.compareAt || null, stock: side.stockQuantity, status: status(side.published) }];
    }));
    return [
      ...baseCells(pair, row.sku, row.name),
      row.both ? 'Both stores' : `Only ${STORES[row.onlyStore1920 ? 'store1920' : 'hamody'].name}`,
      ...STORE_IDS.flatMap((id) => sideCells(pair[id])),
      row.both ? (row.priceMismatch ? 'Different' : 'Same') : '',
      row.priceDiff,
      row.stockDiff,
      row.both && result.detailsReady ? (row.details.map(detailLabel).join(', ') || 'Same') : '',
      ...links(pair),
    ];
  });
  return workbook('Compare', [
    ...BASE, ['Listed on', 16], ...perStore(SIDE),
    ['Price match', 13], ['Price difference (Store1920 − Hamody)', 36, MONEY], ['Stock difference (Store1920 − Hamody)', 36],
    ['Details', 40], ...LINKS,
  ], out);
}

async function exportCosts(filters, selected) {
  const result = await getProductCosts({ ...(selected ? { store: filters.store } : filters), refresh: false, all: true });
  checkErrors(result.errors);
  const wanted = selected ? new Set(selected.map(String)) : null;
  const rows = wanted ? result.rows.filter((row) => wanted.has(row.key)) : result.rows;
  const out = rows.map((row) => [
    row.sku, row.name, row.brand, row.suppliers.join(', '),
    ...result.storeIds.flatMap((id) => {
      const side = row[id];
      if (!side) return [null, null, null, 'Not listed'];
      const margin = side.price > 0 && side.cost > 0 ? (side.price - side.cost) / side.price : null;
      return [side.cost > 0 ? side.cost : null, side.price, margin, side.cost > 0 ? 'Has cost' : 'No cost'];
    }),
  ]);
  return workbook('Product cost', [
    ['SKU', 18], ['Product', 50], ['Brand', 18], ['Supplier', 22],
    ...result.storeIds.flatMap((id) => {
      const name = STORES[id].name;
      return [[`${name} cost (AED)`, 20, MONEY], [`${name} sale price (AED)`, 25, MONEY], [`${name} margin`, 18, '0.0%'], [`${name} cost status`, 22]];
    }),
  ], out);
}

export const EXPORTS = {
  products: { section: 'products', file: 'products', build: exportProducts },
  compare: { section: 'compare', file: 'compare-products', build: exportCompare },
  cost: { section: 'cost', file: 'product-cost', build: exportCosts },
};
