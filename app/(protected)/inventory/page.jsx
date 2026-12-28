'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import { useCanEdit } from '@/components/Access';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import useHubSearch from '@/components/useHubSearch';
import StockSync, { useStockSync } from '@/components/StockSync';
import { money, when } from '@/lib/format';

const STORES = [
  { value: 'all', label: 'All stores' },
  { value: 'store1920', label: 'Store1920' },
  { value: 'hamody', label: 'Hamody' },
];
const NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const STATUS = { in: ['In stock', 'ok'], low: ['Low stock', 'warn'], out: ['Out of stock', 'bad'] };
const MODES = [
  { value: 'set', label: 'Set to' },
  { value: 'add', label: 'Add' },
  { value: 'remove', label: 'Remove' },
];
const SORTS = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'stock_asc', label: 'Lowest stock' },
  { value: 'stock_desc', label: 'Highest stock' },
  { value: 'sold', label: 'Best selling' },
  { value: 'value', label: 'Highest value' },
  { value: 'name', label: 'Name' },
  { value: 'sku', label: 'SKU' },
];
const ACTIONS = {
  add_stock: 'Added', set_stock: 'Set', toggle_in_stock: 'Toggled', bulk_update: 'Bulk update',
  product_edit: 'Product edit', import: 'Import', order_decrement: 'Order', order_restore: 'Order restored',
};
const REASONS = ['New delivery', 'Stock count', 'Damaged', 'Returned', 'Correction'];
const DETAIL_FIELDS = [
  ['barcode', 'Barcode'],
  ['brand', 'Brand'],
  ['supplierName', 'Supplier'],
  ['costPrice', 'Cost (AED)', 'number'],
  ['shippingWeightKg', 'Weight (kg)', 'number'],
  ['lengthCm', 'Length (cm)', 'number'],
  ['widthCm', 'Width (cm)', 'number'],
  ['heightCm', 'Height (cm)', 'number'],
  ['hsCode', 'HS code'],
  ['originCountry', 'Country of origin'],
];
const TOGGLES = [
  ['published', 'Published on store'],
  ['fastDelivery', 'Fast delivery'],
  ['freeShippingEligible', 'Free shipping eligible'],
];

const count = (value) => Number(value || 0).toLocaleString('en-US');
const cash = (value) => `AED ${Math.round(Number(value || 0)).toLocaleString('en-US')}`;
const validQty = (value) => /^\d+$/.test(String(value).trim());
const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
const nextStock = (current, mode, amount) => (mode === 'add' ? current + amount : mode === 'remove' ? Math.max(0, current - amount) : amount);
const primaryOf = (row, store) => (row[store] ? store : row.store1920 ? 'store1920' : 'hamody');
const expectedOf = (row) => Object.fromEntries(['store1920', 'hamody'].filter((id) => row[id]).map((id) => [id, row[id].stock]));

async function api(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Sign in again.');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Something went wrong');
  return payload;
}

const post = (body) => api('/api/inventory', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ confirm: true, ...body }),
});

function bulkSummary(result) {
  const parts = [`Updated stock for ${plural(result.updated, 'product')}.`];
  if (result.unchanged) parts.push(`${count(result.unchanged)} already had that stock.`);
  if (result.skipped?.length) parts.push(`Skipped ${plural(result.skipped.length, 'product')} with options: ${result.skipped.slice(0, 5).join(', ')}${result.skipped.length > 5 ? '…' : ''}.`);
  if (result.ambiguous?.length) parts.push(`Skipped duplicate SKUs: ${result.ambiguous.slice(0, 5).join(', ')}.`);
  if (result.missing?.length) parts.push(`Not found: ${result.missing.slice(0, 8).join(', ')}${result.missing.length > 8 ? ` and ${result.missing.length - 8} more` : ''}.`);
  if (result.conflicts) parts.push(`${plural(result.conflicts, 'listing')} changed while saving and were left alone.`);
  return parts.join(' ');
}

function useEscape(onClose, disabled) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !disabled && !document.querySelector('.drop-menu')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, disabled]);
}

function ReasonInput({ value, onChange }) {
  return (
    <label className="order-filter-group">
      Reason
      <input list="inv-reasons" value={value} maxLength={200} onChange={(e) => onChange(e.target.value)} placeholder="Optional, e.g. New delivery" />
    </label>
  );
}

function QuickStock({ row, store, onSaved }) {
  const editable = useCanEdit();
  const id = primaryOf(row, store);
  const side = row[id];
  const [value, setValue] = useState(String(side.stock));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setValue(String(side.stock)); setError(''); }, [row.key, side.stock, id]);

  if (side.pools.length) {
    return <div className="cost-cell"><b>{count(side.stock)}</b><span className="muted">{side.pools.length} options</span></div>;
  }
  if (!editable) return <div className="cost-cell"><b>{count(side.stock)}</b></div>;
  const dirty = value !== String(side.stock);
  async function save(event) {
    event.preventDefault();
    if (!validQty(value)) { setError('Whole number only'); return; }
    setSaving(true);
    setError('');
    try {
      await post({ key: row.key, store: id, stock: { mode: 'set', amount: Number(value) }, expected: expectedOf(row) });
      onSaved(`${row.sku || row.name} stock set to ${count(value)}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="inv-quick" onSubmit={save}>
      <div>
        <input aria-label={`Stock for ${row.sku || row.name}`} type="number" min="0" step="1" value={value} disabled={saving}
          onChange={(e) => { setValue(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setValue(String(side.stock)); }} />
        {dirty ? <button className="btn tiny" type="submit" disabled={saving}>{saving ? '…' : 'Save'}</button> : null}
      </div>
      {error ? <span className="bad">{error}</span> : null}
    </form>
  );
}

function History({ store, sku = '', version = 0, compact = false }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => setPage(1), [store, sku]);
  useEffect(() => {
    let ignore = false;
    setError('');
    api(`/api/inventory?${new URLSearchParams({ view: 'history', store, sku, page: String(page) })}`)
      .then((payload) => { if (!ignore) setData(payload); })
      .catch((err) => { if (!ignore) setError(err.message); });
    return () => { ignore = true; };
  }, [store, sku, page, version]);

  return (
    <section className={compact ? 'inv-history' : 'report-section'}>
      {compact ? null : <div className="report-head"><h2>Stock history</h2></div>}
      {error ? <p className="error">{error}</p> : null}
      <div className="table-wrap report-table">
        {!data ? <div className="loading">Loading history…</div> : !data.rows.length ? <div className="loading">No stock changes recorded yet.</div> : (
          <table>
            <thead>
              <tr>
                <th>Store</th>
                {compact ? null : <><th>Product</th><th>SKU</th></>}
                <th>Change</th><th>Stock</th><th>Details</th><th>By</th><th>When</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td><span className={`pill ${r.storeId}`}>{r.storeName}</span></td>
                  {compact ? null : <><td className="report-name">{r.productName}</td><td>{r.sku || '—'}</td></>}
                  <td>
                    <span className={r.delta > 0 ? 'good' : r.delta < 0 ? 'bad' : 'muted'}>{r.delta > 0 ? `+${r.delta}` : r.delta ?? '—'}</span>
                    <span className="muted"> {ACTIONS[r.action] || r.action}</span>
                  </td>
                  <td>{r.previousStock ?? '—'} → <b>{r.newStock ?? '—'}</b></td>
                  <td className="report-name">{r.details || '—'}</td>
                  <td>{r.actor || '—'}</td>
                  <td>{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && data.totalPages > 1 ? (
        <div className="pager">
          <button className="btn ghost" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {data.page} of {data.totalPages}</span>
          <button className="btn ghost" type="button" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      ) : null}
    </section>
  );
}

function ItemModal({ row, store, low, suppliers, locations, onClose, onSaved }) {
  const editable = useCanEdit();
  const available = ['store1920', 'hamody'].filter((id) => row[id]);
  const [tab, setTab] = useState('stock');
  const [target, setTarget] = useState(() => primaryOf(row, store));
  const side = row[target];
  const [mode, setMode] = useState('set');
  const [amount, setAmount] = useState(String(side.stock));
  const [pools, setPools] = useState(() => Object.fromEntries(side.pools.map((p) => [p.key, String(p.stock)])));
  const [details, setDetails] = useState(() => ({ ...side.details }));
  const initialMeta = { location: row.location, reorderLevel: row.reorderLevel ?? '', notes: row.notes };
  const [meta, setMeta] = useState(initialMeta);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose, saving);

  function switchTarget(id) {
    const next = row[id];
    setTarget(id);
    setMode('set');
    setAmount(String(next.stock));
    setPools(Object.fromEntries(next.pools.map((p) => [p.key, String(p.stock)])));
    setDetails({ ...next.details });
  }

  const hasPools = side.pools.length > 0;
  const idle = !hasPools && mode !== 'set' && amount === '';
  const stockValid = hasPools ? side.pools.every((p) => validQty(pools[p.key])) : idle || validQty(amount);
  const after = !stockValid ? null : hasPools
    ? side.pools.reduce((sum, p) => sum + Number(pools[p.key]), 0)
    : idle ? side.stock : nextStock(side.stock, mode, Number(amount));
  const other = available.find((id) => id !== target);
  const mismatch = row.sharedStock && other && row[other].stock !== side.stock;
  const [align, setAlign] = useState(false);
  const stockChanged = hasPools
    ? side.pools.some((p) => Number(pools[p.key]) !== p.stock) || align
    : (stockValid && after !== side.stock) || align;

  const changedDetails = {};
  for (const [field, , type] of DETAIL_FIELDS) {
    const value = details[field];
    const same = type === 'number' ? Number(value || 0) === Number(side.details[field] || 0) : String(value).trim() === side.details[field];
    if (!same) changedDetails[field] = value;
  }
  for (const [field] of TOGGLES) if (details[field] !== side.details[field]) changedDetails[field] = details[field];
  const changedMeta = Object.fromEntries(Object.keys(meta).filter((k) => String(meta[k]).trim() !== String(initialMeta[k]).trim()).map((k) => [k, meta[k]]));
  const dirty = stockChanged || Object.keys(changedDetails).length > 0 || Object.keys(changedMeta).length > 0;

  async function save(event) {
    event.preventDefault();
    if (!editable) return;
    if (!stockValid) { setTab('stock'); setError('Enter a whole stock number of 0 or more.'); return; }
    if (String(meta.reorderLevel).trim() !== '' && !validQty(meta.reorderLevel)) { setTab('warehouse'); setError('Reorder level must be a whole number.'); return; }
    const badNumber = DETAIL_FIELDS.find(([field, , type]) => type === 'number' && field in changedDetails && !(Number(details[field] || 0) >= 0));
    if (badNumber) { setTab('details'); setError(`${badNumber[1]} must be 0 or more.`); return; }
    setSaving(true);
    setError('');
    try {
      await post({
        key: row.key,
        store: target,
        expected: expectedOf(row),
        stock: !stockChanged ? undefined : hasPools
          ? { pools: Object.fromEntries(side.pools.filter((p) => align || Number(pools[p.key]) !== p.stock).map((p) => [p.key, Number(pools[p.key])])) }
          : idle ? { mode: 'set', amount: side.stock } : { mode, amount: Number(amount) },
        details: changedDetails,
        warehouse: changedMeta,
        reason,
      });
      onSaved(`Saved ${row.sku || row.name}${stockChanged ? ` with ${count(after)} in stock` : ''}.`);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose(); }}>
      <form className="send-card inv-modal" role="dialog" aria-modal="true" aria-labelledby="inv-title" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="inv-modal-head">
          {row.image ? <img className="thumb" src={row.image} alt="" /> : <span className="thumb" />}
          <div>
            <p className="send-kicker">{row.sku || 'No SKU'}</p>
            <h2 id="inv-title">{row.name}</h2>
          </div>
          <button className="btn ghost tiny" type="button" disabled={saving} onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="inv-sides">
          {available.map((id) => (
            <div key={id}>
              <span className={`pill ${id}`}>{NAMES[id]}</span>
              <b>{count(row[id].stock)} in stock</b>
              <span className="muted">{money(row[id].price)} · {count(row[id].sold)} sold · {row[id].published ? 'Live' : 'Draft'}</span>
            </div>
          ))}
        </div>

        <FilterChips value={tab} onChange={setTab} options={[
          { value: 'stock', label: 'Stock' },
          { value: 'warehouse', label: 'Warehouse' },
          { value: 'details', label: 'Product details' },
          { value: 'history', label: 'History' },
        ]} />

        <div className="inv-modal-body">
          {!row.sharedStock && available.length > 1 && (tab === 'stock' || tab === 'details') ? (
            <div className="order-filter-group">
              <span>{editable ? 'Edit store' : 'Store'}</span>
              <FilterChips value={target} onChange={switchTarget} options={available.map((id) => ({ value: id, label: NAMES[id] }))} />
              <small className="muted">This product keeps separate stock on each store.</small>
            </div>
          ) : null}

          {tab === 'stock' && !editable ? (
            <>
              <div className="inv-preview">
                <span>Stock</span>
                <b>{count(side.stock)}</b>
                <small className="muted">Last changed {when(row.stockUpdatedAt)}.</small>
              </div>
              {hasPools ? (
                <div className="inv-pools">
                  {side.pools.map((p) => (
                    <label key={p.key}>
                      <span>{p.label}{p.sku ? <small className="muted">{p.sku}</small> : null}</span>
                      <input type="number" value={p.stock} disabled readOnly />
                    </label>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}

          <fieldset className="edit-fields" disabled={!editable}>
          {tab === 'stock' && editable ? (
            <>
              {hasPools ? (
                <div className="inv-pools">
                  {side.pools.map((p) => (
                    <label key={p.key}>
                      <span>{p.label}{p.sku ? <small className="muted">{p.sku}</small> : null}</span>
                      <input type="number" min="0" step="1" value={pools[p.key]} onChange={(e) => setPools({ ...pools, [p.key]: e.target.value })} />
                    </label>
                  ))}
                </div>
              ) : (
                <>
                  <div className="order-filter-group">
                    <span>Action</span>
                    <FilterChips value={mode} onChange={(m) => { setMode(m); setAmount(m === 'set' ? String(side.stock) : ''); }} options={MODES} />
                  </div>
                  <label className="order-filter-group">
                    {mode === 'set' ? 'New stock quantity' : mode === 'add' ? 'Quantity to add' : 'Quantity to remove'}
                    <input autoFocus type="number" min="0" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </label>
                </>
              )}
              <div className="inv-preview">
                <span>Stock</span>
                <b>{count(side.stock)} → {after === null ? '—' : count(after)}</b>
                <small className="muted">{row.sharedStock ? 'Updates both Store1920 and Hamody.' : `Updates ${NAMES[target]}.`} Last changed {when(row.stockUpdatedAt)}.</small>
              </div>
              {mismatch ? (
                <label className="inv-check">
                  <input type="checkbox" checked={align} onChange={(e) => setAlign(e.target.checked)} />
                  Match {NAMES[other]} ({count(row[other].stock)}) to this stock
                </label>
              ) : null}
              <ReasonInput value={reason} onChange={setReason} />
            </>
          ) : null}

          {tab === 'warehouse' ? (
            <>
              <div className="inv-grid">
                <label className="order-filter-group">
                  Shelf or bin location
                  <input list="inv-locations" value={meta.location} maxLength={120} placeholder="e.g. Aisle 3 / B2" onChange={(e) => setMeta({ ...meta, location: e.target.value })} />
                </label>
                <label className="order-filter-group">
                  Reorder level
                  <input type="number" min="0" step="1" value={meta.reorderLevel} placeholder={`Default ${low}`} onChange={(e) => setMeta({ ...meta, reorderLevel: e.target.value })} />
                </label>
              </div>
              <datalist id="inv-locations">{locations.map((l) => <option key={l} value={l} />)}</datalist>
              <p className="muted">Stock at or below the reorder level is marked low.</p>
              <label className="order-filter-group">
                Warehouse notes
                <textarea rows={4} maxLength={2000} value={meta.notes} placeholder="Packing notes, supplier lead time, anything the team should know" onChange={(e) => setMeta({ ...meta, notes: e.target.value })} />
              </label>
              <div className="inv-preview">
                <span>Stock value</span>
                <b>{money(row.costValue)} at cost</b>
                <small className="muted">{money(row.retailValue)} at selling price · {count(row.sold)} sold in total</small>
              </div>
            </>
          ) : null}

          {tab === 'details' ? (
            <>
              <div className="inv-grid">
                {DETAIL_FIELDS.map(([field, label, type]) => (
                  <label key={field} className="order-filter-group">
                    {label}
                    <input type={type || 'text'} min={type ? 0 : undefined} step={type ? 'any' : undefined}
                      list={field === 'supplierName' ? 'inv-suppliers' : undefined}
                      value={details[field]} onChange={(e) => setDetails({ ...details, [field]: e.target.value })} />
                  </label>
                ))}
              </div>
              <datalist id="inv-suppliers">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
              <div className="inv-toggles">
                {TOGGLES.map(([field, label]) => (
                  <label key={field} className="inv-check">
                    <input type="checkbox" checked={details[field]} onChange={(e) => setDetails({ ...details, [field]: e.target.checked })} />
                    {label}
                  </label>
                ))}
              </div>
              {editable ? <p className="muted">{row.sharedStock ? 'Changed fields are saved to both stores.' : `Changed fields are saved to ${NAMES[target]}.`}</p> : null}
            </>
          ) : null}
          </fieldset>

          {tab === 'history' ? (row.sku ? <History store="all" sku={row.sku} compact /> : <p className="muted">No SKU to look up history.</p>) : null}
        </div>

        {error ? <p className="error">{error}</p> : null}
        <div className="row-actions inv-modal-foot">
          {editable ? <button className="btn" type="submit" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save changes'}</button> : null}
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>{editable ? 'Cancel' : 'Close'}</button>
        </div>
      </form>
    </div>
  );
}

function SelectionModal({ rows, store, onClose, onSaved }) {
  const [mode, setMode] = useState('set');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose, saving);
  const withOptions = rows.filter((row) => row.store1920?.pools.length || row.hamody?.pools.length).length;

  async function save(event) {
    event.preventDefault();
    if (!validQty(amount)) { setError('Enter a whole number of 0 or more.'); return; }
    setSaving(true);
    setError('');
    try {
      const result = await post({ action: 'bulk', keys: rows.map((r) => r.key), mode, amount: Number(amount), store, reason, source: 'bulk_update' });
      onSaved(bulkSummary(result));
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose(); }}>
      <form className="send-card cost-modal inv-form" role="dialog" aria-modal="true" aria-labelledby="inv-sel-title" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <p className="send-kicker">Inventory</p>
        <h2 id="inv-sel-title">Update stock for {plural(rows.length, 'product')}</h2>
        <div className="order-filter-group"><span>Action</span><FilterChips value={mode} onChange={setMode} options={MODES} /></div>
        <label className="order-filter-group">
          Quantity
          <input autoFocus type="number" min="0" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <ReasonInput value={reason} onChange={setReason} />
        <p className="muted">Shared products are updated on both stores.{withOptions ? ` ${plural(withOptions, 'product')} with options will be skipped.` : ''}</p>
        {error ? <p className="error">{error}</p> : null}
        <div className="row-actions">
          <button className="btn" type="submit" disabled={saving || !validQty(amount)}>{saving ? 'Saving…' : 'Update stock'}</button>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function BulkPanel({ store, onSaved }) {
  const [lines, setLines] = useState('');
  const [mode, setMode] = useState('set');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const total = lines.split(/\r?\n/).filter((line) => line.trim() && !/^sku\s*([,\t=;]|$)/i.test(line.trim())).length;

  async function upload(event) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', chosen);
      const payload = await api('/api/inventory', { method: 'POST', body: form });
      setLines(payload.lines.join('\n'));
      setFile(chosen.name);
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const result = await post({ action: 'bulk', lines, mode, store, reason, source: file ? 'excel' : 'sku_list' });
      setLines('');
      setFile('');
      setReason('');
      onSaved(bulkSummary(result));
    } catch (err) {
      setError(err.message);
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <div className="panel cost-bulk">
      <div className="report-head">
        <h2>Bulk stock update by SKU</h2>
        <button className="btn tiny ghost" type="button" disabled={busy} onClick={() => input.current?.click()}>Upload Excel or CSV</button>
        <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={upload} />
      </div>
      <p className="muted">One SKU or barcode per line, like <code>ST4001,20</code>. Files need SKU and Stock columns.{file ? ` Loaded from ${file}.` : ''}</p>
      <textarea aria-label="SKU and stock lines" rows={5} value={lines} placeholder={'ST4001,20\nST4002,5'} onChange={(e) => { setLines(e.target.value); setConfirming(false); if (!e.target.value) setFile(''); }} />
      <div className="manifest-filters cost-bulk-row">
        <div className="order-filter-group"><span>Action</span><FilterChips value={mode} onChange={(m) => { setMode(m); setConfirming(false); }} options={MODES} /></div>
        <label>
          Reason
          <input list="inv-reasons" value={reason} maxLength={200} placeholder="Optional" onChange={(e) => setReason(e.target.value)} />
        </label>
        {confirming ? (
          <>
            <button className="btn" type="button" disabled={busy} onClick={save}>{busy ? 'Saving…' : `Confirm ${mode === 'set' ? 'new stock' : mode === 'add' ? 'adding stock' : 'removing stock'} for ${plural(total, 'SKU')}`}</button>
            <button className="btn ghost" type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button className="btn" type="button" disabled={busy || !total} onClick={() => setConfirming(true)}>{busy ? 'Reading file…' : `Update ${total ? plural(total, 'SKU') : 'stock'}`}</button>
        )}
      </div>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

export default function InventoryPage() {
  const editable = useCanEdit();
  const [store, setStore] = useState('all');
  const [filter, setFilter] = useState('all');
  const [brand, setBrand] = useState('');
  const [supplier, setSupplier] = useState('');
  const [location, setLocation] = useState('');
  const [listing, setListing] = useState('');
  const [sort, setSort] = useState('updated');
  const [low, setLow] = useState('4');
  const [lowApplied, setLowApplied] = useState('4');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(() => new Map());
  const [editing, setEditing] = useState(null);
  const [selectionOpen, setSelectionOpen] = useState(false);
  const [panel, setPanel] = useState('');
  const [version, setVersion] = useState(0);
  const force = useRef(false);
  const ready = useHubSearch(setQ, setSearch);

  useEffect(() => {
    const saved = window.localStorage.getItem('inventory-low');
    if (saved && validQty(saved)) { setLow(saved); setLowApplied(saved); }
    const url = new URL(window.location.href);
    const linked = url.searchParams.get('supplier');
    if (linked) {
      setSupplier(linked);
      url.searchParams.delete('supplier');
      setTimeout(() => window.history.replaceState(null, '', url.pathname + url.search), 0);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(q.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    if (!validQty(low)) return undefined;
    const timer = setTimeout(() => {
      setLowApplied(low);
      window.localStorage.setItem('inventory-low', low);
    }, 400);
    return () => clearTimeout(timer);
  }, [low]);

  const query = new URLSearchParams({ store, filter, brand, supplier, location, listing, sort, low: lowApplied, q: search }).toString();

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const refresh = force.current ? '&refresh=1' : '';
    force.current = false;
    loadWithProgress(`/api/inventory?${query}&page=${page}${refresh}`, controller.signal)
      .then((payload) => { if (!controller.signal.aborted && payload) setData(payload); })
      .catch((err) => {
        if (controller.signal.aborted) return;
        failProgress();
        setError(err.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [ready, query, page, version, loadWithProgress, failProgress]);

  const liveQuery = `${query}&page=${page}&live=1`;
  const liveRef = useRef(liveQuery);
  liveRef.current = liveQuery;
  const stockSync = useStockSync(async () => {
    const current = liveRef.current;
    try {
      const payload = await api(`/api/inventory?${current}`);
      if (liveRef.current === current) setData(payload);
    } catch {
      // The next stock change refreshes again.
    }
  }, loading || Boolean(editing || selectionOpen));

  const change = (setter) => (value) => {
    setter(value);
    setPage(1);
    setSelected(new Map());
  };

  function saved(message) {
    setEditing(null);
    setSelectionOpen(false);
    setSelected(new Map());
    setNotice(message);
    setVersion((v) => v + 1);
  }

  const rows = data?.rows || [];
  const allOnPage = rows.length > 0 && rows.every((row) => selected.has(row.key));
  function toggle(row) {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(row.key)) next.delete(row.key);
      else next.set(row.key, row);
      return next;
    });
  }
  function togglePage(on) {
    setSelected((current) => {
      const next = new Map(current);
      for (const row of rows) {
        if (on) next.set(row.key, row);
        else next.delete(row.key);
      }
      return next;
    });
  }

  const stats = data?.stats;
  const filtersOn = store !== 'all' || filter !== 'all' || brand || supplier || location || listing || q;
  const cards = [
    { id: 'all', tone: 'blue', label: 'Products', value: stats && count(stats.products), note: stats && `${count(stats.units)} units in stock` },
    { id: 'in', tone: 'teal', label: 'In stock', value: stats && count(stats.in), note: stats && `Above ${lowApplied} units` },
    { id: 'low', tone: 'orange', label: 'Low stock', value: stats && count(stats.low), note: stats && `${lowApplied} or fewer` },
    { id: 'out', tone: 'pink', label: 'Out of stock', value: stats && count(stats.out), note: stats && '0 units' },
    { id: 'value', tone: 'violet', label: 'Stock value', value: stats && cash(stats.costValue), note: stats && `${cash(stats.retailValue)} retail` },
  ];

  return (
    <Shell
      title="Inventory"
      subtitle="Update warehouse stock and product details across both stores."
      actions={(
        <>
          <StockSync status={stockSync} />
          <button className="btn ghost" type="button" disabled={loading} onClick={() => { force.current = true; setVersion((v) => v + 1); }}>Refresh</button>
          <a className="btn ghost" href={`/api/inventory?${query}&format=xlsx`}>Export Excel</a>
          {editable ? <button className="btn" type="button" onClick={() => setPanel(panel === 'bulk' ? '' : 'bulk')}>{panel === 'bulk' ? 'Hide bulk update' : 'Bulk update'}</button> : null}
        </>
      )}
    >
      <datalist id="inv-reasons">{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
      <LoadProgress progress={progress} />
      <div className="stats report-stats inv-stats">
        {cards.map((card) => (
          <button key={card.id} type="button" className={`stat ${card.tone}${filter === card.id && card.id !== 'all' ? ' active' : ''}`}
            onClick={() => (card.id === 'value' ? change(setSort)('value') : change(setFilter)(filter === card.id ? 'all' : card.id))}>
            <span>{card.label}</span>
            <b>{card.value ?? '—'}</b>
            <small>{card.note || ' '}</small>
          </button>
        ))}
      </div>

      <div className="manifest-filters">
        <label className="cost-search">
          Search
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Product, SKU, barcode, brand, supplier, or location" />
        </label>
        <div className="order-filter-group"><span>Store</span><FilterChips value={store} onChange={change(setStore)} options={STORES} /></div>
        <div className="order-filter-group report-select">
          <span>Brand</span>
          <DropDown ariaLabel="Brand" searchable value={brand} onChange={change(setBrand)} options={[{ value: '', label: 'All brands' }, ...(data?.brands || []).map((b) => ({ value: b, label: b }))]} />
        </div>
        <div className="order-filter-group report-select">
          <span>Supplier</span>
          <DropDown ariaLabel="Supplier" searchable value={supplier} onChange={change(setSupplier)} options={[{ value: '', label: 'All suppliers' }, { value: '__none', label: 'No supplier' }, ...(data?.suppliers || []).map((s) => ({ value: s, label: s }))]} />
        </div>
        {data?.locations?.length ? (
          <div className="order-filter-group report-select">
            <span>Location</span>
            <DropDown ariaLabel="Location" searchable value={location} onChange={change(setLocation)} options={[{ value: '', label: 'All locations' }, ...data.locations.map((l) => ({ value: l, label: l }))]} />
          </div>
        ) : null}
        <div className="order-filter-group report-select">
          <span>Listing</span>
          <DropDown ariaLabel="Listing" value={listing} onChange={change(setListing)} options={[{ value: '', label: 'Live and draft' }, { value: 'live', label: 'Live' }, { value: 'draft', label: 'Draft' }]} />
        </div>
        <div className="order-filter-group report-select">
          <span>Sort by</span>
          <DropDown ariaLabel="Sort by" value={sort} onChange={change(setSort)} options={SORTS} />
        </div>
        <label className="inv-low">
          Low stock at
          <input type="number" min="0" step="1" value={low} onChange={(e) => setLow(e.target.value)} />
        </label>
        <div className="order-filter-group">
          <span>Stock status</span>
          <FilterChips
            value={filter}
            onChange={change(setFilter)}
            options={[
              { value: 'all', label: 'All' },
              { value: 'in', label: 'In stock' },
              { value: 'low', label: 'Low' },
              { value: 'out', label: 'Out' },
              { value: 'differs', label: `Differs${stats ? ` (${count(stats.differs)})` : ''}` },
            ]}
          />
        </div>
        {filtersOn ? (
          <button className="btn ghost" type="button" onClick={() => {
            setStore('all'); setFilter('all'); setBrand(''); setSupplier(''); setLocation(''); setListing(''); setQ(''); setSearch(''); setPage(1); setSelected(new Map());
          }}>Clear filters</button>
        ) : null}
      </div>

      <div className="bulk-bar courier-bulk">
        <button className="btn ghost" type="button" onClick={() => setPanel(panel === 'history' ? '' : 'history')}>{panel === 'history' ? 'Hide history' : 'Stock history'}</button>
        {selected.size ? (
          <>
            <span>{selected.size} selected</span>
            <button className="btn" type="button" onClick={() => setSelectionOpen(true)}>Update stock for selected</button>
            <button className="btn ghost" type="button" onClick={() => setSelected(new Map())}>Clear</button>
          </>
        ) : editable ? <span className="muted">Type a new quantity in the Stock column and press Enter to save.</span> : null}
      </div>

      {notice ? <p className="courier-note good-note">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p> : null}
      {error ? <p className="error">{error}</p> : null}
      {(data?.errors || []).map((item) => <p className="error" key={item.storeId}>{NAMES[item.storeId] || item.storeId}: {item.error}</p>)}
      {panel === 'bulk' ? <BulkPanel store={store} onSaved={saved} /> : null}
      {panel === 'history' ? <History store={store} version={version} /> : null}
      <div className="table-wrap report-table" hidden={!data && !error}>
        {!data ? (error ? <div className="loading">Inventory could not be loaded.</div> : null) : !rows.length ? <div className="loading">No products match these filters.</div> : (
          <table className="inv-table">
            <thead>
              <tr>
                {editable ? <th className="check-cell"><input type="checkbox" aria-label="Select all products on this page" checked={allOnPage} onChange={(e) => togglePage(e.target.checked)} /></th> : null}
                <th>Product</th>
                <th>SKU</th>
                <th>Stock</th>
                <th>Status</th>
                <th>Stores</th>
                <th>Supplier / location</th>
                <th>Sold</th>
                <th>Value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const [label, tone] = STATUS[row.status];
                const side = row[primaryOf(row, store)];
                return (
                  <tr key={row.key}>
                    {editable ? <td className="check-cell"><input type="checkbox" aria-label={`Select ${row.sku || row.name}`} checked={selected.has(row.key)} onChange={() => toggle(row)} /></td> : null}
                    <td>
                      <div className="cost-product">
                        {row.image ? <img className="thumb" src={row.image} alt="" loading="lazy" /> : <span className="thumb" />}
                        <div>
                          <button type="button" className="inv-name" onClick={() => setEditing(row)}>{row.name}</button>
                          <span className="muted">{[row.brand, side.published ? '' : 'Draft', row.store1920?.ad || row.hamody?.ad ? 'Ad product · stock not synced' : ''].filter(Boolean).join(' · ')}</span>
                        </div>
                      </div>
                    </td>
                    <td className="inv-sku"><div>{row.sku || '—'}</div>{row.barcode ? <span className="muted">{row.barcode}</span> : null}</td>
                    <td><QuickStock row={row} store={store} onSaved={saved} /></td>
                    <td className="inv-status">
                      <span className={`status ${tone}`}>{label}</span>
                      {row.stockUpdatedAt ? <span className="muted" title="Last stock update">{when(row.stockUpdatedAt)}</span> : null}
                    </td>
                    <td>
                      <div className="inv-stores">
                        {['store1920', 'hamody'].map((id) => (
                          <span key={id} className={row[id] ? '' : 'muted'}>
                            <i className={id} />{NAMES[id]} <b>{row[id] ? count(row[id].stock) : '—'}</b>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="inv-where">
                      <div>{row.suppliers.length ? row.suppliers.map((name, i) => (
                        <span key={name}>{i ? ', ' : ''}<Link className="inv-link" href={`/suppliers?open=${encodeURIComponent(name)}`}>{name}</Link></span>
                      )) : <span className="muted">No supplier</span>}</div>
                      {row.location ? <span className="muted">{row.location}</span> : null}
                    </td>
                    <td>{count(row.sold)}</td>
                    <td>{row.costValue > 0 ? money(row.costValue) : <span className="muted">—</span>}</td>
                    <td><button className="btn tiny ghost" type="button" onClick={() => setEditing(row)}>Details</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="pager" hidden={!data}>
        <button className="btn ghost" type="button" disabled={!data || data.page <= 1 || loading} onClick={() => setPage(data.page - 1)}>Previous</button>
        <span>Page {data?.page || 1} of {data?.totalPages || 1} · {plural(data?.total || 0, 'product')}</span>
        <button className="btn ghost" type="button" disabled={!data || data.page >= data.totalPages || loading} onClick={() => setPage(data.page + 1)}>Next</button>
      </div>

      {editing ? <ItemModal row={editing} store={store} low={lowApplied} suppliers={data?.suppliers || []} locations={data?.locations || []} onClose={() => setEditing(null)} onSaved={saved} /> : null}
      {selectionOpen ? <SelectionModal rows={[...selected.values()]} store={store} onClose={() => setSelectionOpen(false)} onSaved={saved} /> : null}
    </Shell>
  );
}
