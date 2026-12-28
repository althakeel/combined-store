import { ObjectId } from 'mongodb';
import ExcelJS from 'exceljs';
import { getStoreDb } from '@/lib/mongo';
import { STORES, STORE_IDS, resolveStoreIds } from '@/lib/stores';
import { getInventoryRows, invalidateInventory } from '@/lib/inventory';

const FIELDS = ['name', 'company', 'contactName', 'phone', 'email', 'address', 'city', 'country', 'trn', 'notes'];
const LOW = 4;
const text = (value) => String(value ?? '').trim();
const keyOf = (value) => text(value).toLowerCase();
const iso = (value) => (value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toISOString() : null);
const validId = (id) => /^[a-f\d]{24}$/i.test(text(id));
const exact = (value) => new RegExp(`^\\s*${text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');

function serialize(doc) {
  const out = { id: String(doc._id), isActive: doc.isActive !== false, createdAt: iso(doc.createdAt), updatedAt: iso(doc.updatedAt) };
  for (const field of FIELDS) out[field] = text(doc[field]);
  return out;
}

async function loadSuppliers() {
  const errors = [];
  const byStore = {};
  await Promise.all(STORE_IDS.map(async (storeId) => {
    try {
      const db = await getStoreDb(storeId);
      byStore[storeId] = (await db.collection('suppliers').find({}).toArray()).map(serialize).filter((s) => s.name);
    } catch (error) {
      byStore[storeId] = [];
      errors.push({ storeId, error: error?.message || 'Could not load suppliers' });
    }
  }));
  return { byStore, errors };
}

function emptyStats() {
  return { products: 0, units: 0, inStock: 0, low: 0, out: 0, sold: 0, costValue: 0, retailValue: 0, store1920: 0, hamody: 0, brands: new Set() };
}

function addProduct(stats, row) {
  const side = row.store1920 || row.hamody;
  const cost = side.cost || row.hamody?.cost || 0;
  stats.products += 1;
  stats.units += side.stock;
  if (side.stock <= 0) stats.out += 1;
  else if (side.stock <= (row.reorderLevel ?? LOW)) stats.low += 1;
  else stats.inStock += 1;
  stats.sold += row.sold;
  stats.costValue += side.stock * cost;
  stats.retailValue += side.stock * side.price;
  for (const id of STORE_IDS) if (row[id]) stats[id] += 1;
  if (row.brand) stats.brands.add(row.brand);
}

async function build(force, onProgress) {
  const [{ byStore, errors }, inventory] = await Promise.all([loadSuppliers(), getInventoryRows(force, onProgress)]);
  onProgress?.('match');
  const map = new Map();
  const entry = (name) => {
    const key = keyOf(name);
    if (!map.has(key)) map.set(key, { key, name: text(name), store1920: null, hamody: null, stats: emptyStats() });
    return map.get(key);
  };
  for (const storeId of STORE_IDS) {
    for (const supplier of byStore[storeId]) {
      const item = entry(supplier.name);
      if (!item[storeId]) item[storeId] = supplier;
    }
  }
  let unassigned = 0;
  for (const row of inventory.rows) {
    const names = new Map(row.suppliers.map((s) => [keyOf(s), s]));
    if (!names.size) unassigned += 1;
    for (const name of names.values()) addProduct(entry(name).stats, row);
  }
  const suppliers = [...map.values()].map((item) => {
    const records = STORE_IDS.map((id) => item[id]).filter(Boolean);
    const details = Object.fromEntries(FIELDS.map((field) => [field, records.find((r) => r[field])?.[field] || '']));
    details.name = item.name;
    details.isActive = records.length ? records.some((r) => r.isActive) : true;
    const { brands, ...stats } = item.stats;
    return {
      ...item,
      details,
      saved: records.length > 0,
      brands: [...brands].sort((a, b) => a.localeCompare(b)),
      updatedAt: records.map((r) => r.updatedAt).filter(Boolean).sort().pop() || null,
      stats,
    };
  }).sort((a, b) => b.stats.products - a.stats.products || a.name.localeCompare(b.name));
  const allErrors = [...errors, ...inventory.errors.filter((e) => !errors.some((x) => x.storeId === e.storeId))];
  return { suppliers, unassigned, errors: allErrors };
}

export async function getSuppliers({ refresh } = {}, onProgress) {
  return build(refresh === '1', onProgress);
}

export async function buildSuppliersWorkbook() {
  const { suppliers } = await build(false);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Suppliers');
  sheet.columns = [
    ['Supplier', 26], ['Company', 26], ['Contact', 20], ['Phone', 18], ['Email', 28], ['Address', 32], ['City', 14],
    ['Country', 14], ['TRN', 18], ['Status', 10], ['Stores', 20], ['Products', 10], ['Units in stock', 14],
    ['Low stock', 10], ['Out of stock', 12], ['Sold', 10], ['Stock value at cost (AED)', 22], ['Notes', 30],
  ].map(([header, width]) => ({ header, width }));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  for (const s of suppliers) {
    const d = s.details;
    sheet.addRow([
      d.name, d.company, d.contactName, d.phone, d.email, d.address, d.city, d.country, d.trn,
      d.isActive ? 'Active' : 'Inactive', STORE_IDS.filter((id) => s[id]).map((id) => STORES[id].name).join(', '),
      s.stats.products, s.stats.units, s.stats.low, s.stats.out, s.stats.sold, Math.round(s.stats.costValue * 100) / 100, d.notes,
    ]);
  }
  return workbook.xlsx.writeBuffer();
}

function clean(input = {}) {
  const out = {};
  for (const field of FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, field)) out[field] = text(input[field]).slice(0, field === 'notes' ? 2000 : 300);
  }
  if (Object.prototype.hasOwnProperty.call(input, 'isActive')) out.isActive = input.isActive !== false;
  if ('name' in out && !out.name) throw new Error('Supplier name is required.');
  return out;
}

async function ownerId(db) {
  const sample = await db.collection('suppliers').findOne({ storeId: { $exists: true } }, { projection: { storeId: 1 } })
    || await db.collection('products').findOne({ storeId: { $exists: true } }, { projection: { storeId: 1 } });
  const id = text(sample?.storeId) || text((await db.collection('stores').findOne({}, { projection: { _id: 1 } }))?._id);
  if (!validId(id)) throw new Error('Could not find the store for this supplier.');
  return new ObjectId(id);
}

async function createSupplier(db, fields) {
  const now = new Date();
  const doc = {
    storeId: await ownerId(db),
    ...Object.fromEntries(FIELDS.map((field) => [field, fields[field] || ''])),
    isActive: fields.isActive !== false,
    createdBy: 'HAM Store Hub',
    createdAt: now,
    updatedAt: now,
    __v: 0,
  };
  const { insertedId } = await db.collection('suppliers').insertOne(doc);
  return { ...doc, _id: insertedId };
}

async function renameOnProducts(db, supplier, nextName, link = false) {
  const id = supplier._id;
  const old = exact(supplier.name);
  const products = db.collection('products');
  const docs = await products.find({
    $or: [{ supplierId: { $in: [id, String(id)] } }, { supplierIds: { $in: [id, String(id)] } }, { supplierName: old }, { supplierNames: old }],
  }, { projection: { supplierId: 1, supplierIds: 1, supplierName: 1, supplierNames: 1 } }).batchSize(5000).toArray();
  const ops = [];
  for (const doc of docs) {
    const set = {};
    const primary = String(doc.supplierId || '') === String(id) || keyOf(doc.supplierName) === keyOf(supplier.name);
    if (primary) {
      if (doc.supplierName !== nextName) set.supplierName = nextName;
      if (link && !doc.supplierId) set.supplierId = id;
    }
    if (Array.isArray(doc.supplierNames)) {
      const names = doc.supplierNames.map((n) => (keyOf(n) === keyOf(supplier.name) ? nextName : n));
      if (names.some((n, i) => n !== doc.supplierNames[i])) set.supplierNames = names;
    }
    if (link && !(Array.isArray(doc.supplierIds) && doc.supplierIds.length)) set.supplierIds = [id];
    if (Object.keys(set).length) ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set: set } } });
  }
  if (ops.length) await products.bulkWrite(ops, { ordered: false });
  return ops.length;
}

export async function saveSupplier({ ids = {}, original = '', store = 'all', fields = {}, base = {} }) {
  const changes = clean(fields);
  const fallback = clean(base);
  const targets = resolveStoreIds(store);
  const name = changes.name || fallback.name || text(original);
  if (!name) throw new Error('Supplier name is required.');

  const plan = await Promise.all(targets.map(async (storeId) => {
    const db = await getStoreDb(storeId);
    const collection = db.collection('suppliers');
    const id = ids?.[storeId];
    const current = validId(id) ? await collection.findOne({ _id: new ObjectId(id) }) : null;
    if (validId(id) && !current) throw new Error(`This supplier no longer exists on ${STORES[storeId].name}. Refresh and try again.`);
    const clash = await collection.findOne({ name: exact(name), ...(current ? { _id: { $ne: current._id } } : {}) }, { projection: { _id: 1 } });
    if (clash) throw new Error(`A supplier named ${name} already exists on ${STORES[storeId].name}.`);
    return { storeId, db, current };
  }));

  let renamed = 0;
  for (const { db, current } of plan) {
    if (current) {
      if (Object.keys(changes).length) {
        await db.collection('suppliers').updateOne({ _id: current._id }, { $set: { ...changes, updatedAt: new Date() } });
      }
      if (changes.name && changes.name !== text(current.name)) renamed += await renameOnProducts(db, current, changes.name);
    } else {
      const created = await createSupplier(db, { ...fallback, ...changes, name });
      renamed += await renameOnProducts(db, { _id: created._id, name: text(original) || name }, name, true);
    }
  }
  invalidateInventory();
  return { ok: true, name, renamed };
}
