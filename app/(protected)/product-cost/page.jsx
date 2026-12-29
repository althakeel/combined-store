'use client';

import { useEffect, useRef, useState } from 'react';
import Shell from '@/components/Shell';
import ExportExcel from '@/components/ExportExcel';
import { useCanEdit } from '@/components/Access';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { money, when } from '@/lib/format';

const STORES = [
  { value: 'all', label: 'All stores' },
  { value: 'store1920', label: 'Store1920' },
  { value: 'hamody', label: 'Hamody' },
];
const NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const SOURCES = { excel: 'Excel', sku_list: 'SKU list', selection: 'Selection', row_edit: 'Row edit', product_edit: 'Product edit', product_edit_json: 'Product edit', bulk_update: 'Bulk edit' };

const validCost = (value) => String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
const margin = (price, cost) => (price > 0 && cost > 0 ? ((price - cost) / price) * 100 : null);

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

function summary(result) {
  const parts = [`Updated ${result.updated} listing${result.updated === 1 ? '' : 's'} (Store1920 ${result.store1920}, Hamody ${result.hamody}).`];
  if (result.unchanged) parts.push(`${result.unchanged} already had that cost.`);
  if (result.missing?.length) parts.push(`Not found: ${result.missing.slice(0, 10).join(', ')}${result.missing.length > 10 ? ` and ${result.missing.length - 10} more` : ''}.`);
  return parts.join(' ');
}

function CostCell({ side }) {
  if (!side) return <span className="muted">Not listed</span>;
  const m = margin(side.price, side.cost);
  return (
    <div className="cost-cell">
      <b>{side.cost > 0 ? money(side.cost) : <span className="status warn">No cost</span>}</b>
      <span className="muted">Sale {money(side.price)}</span>
      {m !== null ? <span className={m < 0 ? 'bad' : 'good'}>{m.toFixed(1)}% margin</span> : null}
    </div>
  );
}

function CostModal({ rows, store, onClose, onSaved }) {
  const single = rows.length === 1 ? rows[0] : null;
  const available = ['store1920', 'hamody'].filter((id) => rows.some((row) => row[id]));
  const [target, setTarget] = useState(() => (available.includes(store) ? store : available.length > 1 ? 'all' : available[0]));
  const [cost, setCost] = useState(() => {
    if (!single) return '';
    const value = single[store]?.cost || single.store1920?.cost || single.hamody?.cost || 0;
    return value > 0 ? String(value) : '';
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const targets = rows.flatMap((row) => available.filter((id) => (target === 'all' || target === id) && row[id]).map((id) => ({ storeId: id, id: row[id].id })));

  async function save(event) {
    event.preventDefault();
    if (!validCost(cost)) {
      setError('Enter a cost of 0 or more.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await api('/api/product-cost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, targets, cost, source: single ? 'row_edit' : 'selection' }),
      });
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose(); }}>
      <form className="send-card cost-modal" role="dialog" aria-modal="true" aria-labelledby="cost-title" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <p className="send-kicker">Product cost</p>
        <h2 id="cost-title">{single ? single.sku || 'Edit cost' : `Set cost for ${rows.length} products`}</h2>
        {single ? <p className="muted">{single.name}</p> : null}
        <div className="order-filter-group">
          <span>Apply to</span>
          <FilterChips
            value={target}
            onChange={setTarget}
            options={[...(available.length > 1 ? [{ value: 'all', label: 'Both stores' }] : []), ...available.map((id) => ({ value: id, label: NAMES[id] }))]}
          />
        </div>
        <label className="order-filter-group">
          Cost (AED)
          <input autoFocus type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.00" />
        </label>
        {single ? (
          <div className="cost-preview">
            {available.filter((id) => target === 'all' || target === id).map((id) => {
              const side = single[id];
              const m = validCost(cost) ? margin(side.price, Number(cost)) : null;
              return (
                <div key={id}>
                  <span className={`pill ${id}`}>{NAMES[id]}</span>
                  <span>{money(side.cost)} → {validCost(cost) ? money(cost) : '—'}</span>
                  <span className={m !== null && m < 0 ? 'bad' : 'muted'}>{m !== null ? `${m.toFixed(1)}% margin` : `Sale ${money(side.price)}`}</span>
                </div>
              );
            })}
          </div>
        ) : <p className="muted">{targets.length} store listing{targets.length === 1 ? '' : 's'} will get this cost.</p>}
        {error ? <p className="error">{error}</p> : null}
        <div className="row-actions">
          <button className="btn" type="submit" disabled={saving || !targets.length}>{saving ? 'Saving…' : 'Save cost'}</button>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function BulkPanel({ store, onSaved }) {
  const [target, setTarget] = useState(store);
  const [skus, setSkus] = useState('');
  const [cost, setCost] = useState('');
  const [file, setFile] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const count = skus.split(/\r?\n/).filter((line) => line.trim() && !/^sku\s*([,\t=;]|$)/i.test(line.trim())).length;

  async function upload(event) {
    const chosen = event.target.files?.[0];
    event.target.value = '';
    if (!chosen) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', chosen);
      const { lines } = await api('/api/product-cost', { method: 'POST', body: form });
      setSkus(lines.join('\n'));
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
      const result = await api('/api/product-cost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, skus, cost, store: target, source: file ? 'excel' : 'sku_list' }),
      });
      setSkus('');
      setCost('');
      setFile('');
      setConfirming(false);
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel cost-bulk">
      <div className="report-head">
        <h2>Bulk update by SKU</h2>
        <button className="btn tiny ghost" type="button" disabled={busy} onClick={() => input.current?.click()}>Upload Excel or CSV</button>
        <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={upload} />
      </div>
      <p className="muted">One SKU per line, like <code>ST4001,12.50</code>. Files need SKU and Product cost columns.{file ? ` Loaded from ${file}.` : ''}</p>
      <textarea aria-label="SKU and cost lines" rows={5} value={skus} placeholder={'ST4001,12.50\nST4002,8'} onChange={(e) => { setSkus(e.target.value); setConfirming(false); if (!e.target.value) setFile(''); }} />
      <div className="manifest-filters cost-bulk-row">
        <div className="order-filter-group">
          <span>Apply to</span>
          <FilterChips value={target} onChange={(v) => { setTarget(v); setConfirming(false); }} options={[{ value: 'all', label: 'Both stores' }, ...STORES.slice(1)]} />
        </div>
        <label>
          Cost for lines without one (AED)
          <input type="number" min="0" step="0.01" value={cost} placeholder="Optional" onChange={(e) => { setCost(e.target.value); setConfirming(false); }} />
        </label>
        {confirming ? (
          <>
            <button className="btn" type="button" disabled={busy} onClick={save}>{busy ? 'Saving…' : `Confirm ${count} SKU${count === 1 ? '' : 's'} on ${target === 'all' ? 'both stores' : NAMES[target]}`}</button>
            <button className="btn ghost" type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button className="btn" type="button" disabled={busy || !count} onClick={() => setConfirming(true)}>{busy ? 'Reading file…' : `Update ${count || ''} cost${count === 1 ? '' : 's'}`}</button>
        )}
      </div>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

function History({ store, version }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => setPage(1), [store]);
  useEffect(() => {
    let ignore = false;
    setError('');
    api(`/api/product-cost?view=history&store=${store}&page=${page}`)
      .then((payload) => { if (!ignore) setData(payload); })
      .catch((err) => { if (!ignore) setError(err.message); });
    return () => { ignore = true; };
  }, [store, page, version]);

  return (
    <section className="report-section">
      <div className="report-head"><h2>Cost history</h2></div>
      {error ? <p className="error">{error}</p> : null}
      <div className="table-wrap report-table">
        {!data ? <div className="loading">Loading history…</div> : !data.rows.length ? <div className="loading">No cost changes yet.</div> : (
          <table>
            <thead><tr><th>Store</th><th>Product</th><th>SKU</th><th>Before</th><th>After</th><th>Source</th><th>By</th><th>When</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id}>
                  <td><span className={`pill ${r.storeId}`}>{r.storeName}</span></td>
                  <td className="report-name">{r.productName}</td><td>{r.sku || '—'}</td>
                  <td>{money(r.previousCost)}</td><td><b>{money(r.newCost)}</b></td>
                  <td>{SOURCES[r.source] || r.source || '—'}</td><td>{r.actor || '—'}</td><td>{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data ? (
        <div className="pager">
          <button className="btn" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {data.page} of {data.totalPages}</span>
          <button className="btn" type="button" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      ) : null}
    </section>
  );
}

export default function ProductCostPage() {
  const editable = useCanEdit();
  const [store, setStore] = useState('all');
  const [filter, setFilter] = useState('all');
  const [brand, setBrand] = useState('');
  const [supplier, setSupplier] = useState('');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(() => new Map());
  const [editing, setEditing] = useState(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const force = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ store, filter, brand, supplier, q: search, page: String(page) });
    if (force.current) {
      params.set('refresh', '1');
      force.current = false;
    }
    loadWithProgress(`/api/product-cost?${params}`, controller.signal)
      .then((payload) => { if (!controller.signal.aborted && payload) setData(payload); })
      .catch((err) => {
        if (controller.signal.aborted) return;
        failProgress();
        setError(err.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [store, filter, brand, supplier, search, page, version, loadWithProgress, failProgress]);

  const change = (setter) => (value) => {
    setter(value);
    setPage(1);
    setSelected(new Map());
  };

  function saved(result) {
    setEditing(null);
    setSelected(new Map());
    setNotice(summary(result));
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
  const shown = store === 'all' ? ['store1920', 'hamody'] : [store];
  const filtersOn = store !== 'all' || filter !== 'all' || brand || supplier || q;

  return (
    <Shell title="Product cost" subtitle="Set what each product costs you. Reports use this to work out profit." actions={<ExportExcel kind="cost" filters={{ store, filter, brand, supplier, q: search }} count={data?.total} disabled={loading || !data?.total} onError={setError} />}>

      <LoadProgress progress={progress} />
      <div className="stats report-stats">
        <div className="stat blue"><span>Store listings</span><b>{stats?.products ?? '—'}</b></div>
        <div className="stat teal"><span>With cost</span><b>{stats?.withCost ?? '—'}</b></div>
        <div className="stat orange"><span>Need cost</span><b>{stats?.missing ?? '—'}</b></div>
        <div className="stat violet"><span>Cost differs between stores</span><b>{stats?.differs ?? '—'}</b></div>
      </div>

      <div className="manifest-filters">
        <label className="cost-search">
          Search
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Product, SKU, brand, or supplier" />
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
        <div className="order-filter-group">
          <span>Cost</span>
          <FilterChips
            value={filter}
            onChange={change(setFilter)}
            options={[{ value: 'all', label: 'All' }, { value: 'missing', label: 'Missing cost' }, { value: 'set', label: 'Has cost' }, { value: 'differs', label: 'Differs' }]}
          />
        </div>
        {filtersOn ? (
          <button className="btn ghost" type="button" onClick={() => { setStore('all'); setFilter('all'); setBrand(''); setSupplier(''); setQ(''); setSearch(''); setPage(1); setSelected(new Map()); }}>Clear filters</button>
        ) : null}
      </div>

      <div className="bulk-bar courier-bulk">
        {editable ? <button className="btn" type="button" onClick={() => setBulkOpen((v) => !v)}>{bulkOpen ? 'Hide bulk update' : 'Bulk update by SKU'}</button> : null}
        <button className="btn ghost" type="button" onClick={() => setHistoryOpen((v) => !v)}>{historyOpen ? 'Hide history' : 'Cost history'}</button>
        <button className="btn ghost" type="button" disabled={loading} onClick={() => { force.current = true; setVersion((v) => v + 1); }}>Refresh</button>
        {selected.size ? (
          <>
            <span>{selected.size} selected</span>
            <button className="btn" type="button" onClick={() => setEditing([...selected.values()])}>Set cost for selected</button>
            <ExportExcel kind="cost" filters={{ store, filter, brand, supplier, q: search }} selected={[...selected.keys()]} onError={setError} />
            <button className="btn ghost" type="button" onClick={() => setSelected(new Map())}>Clear</button>
          </>
        ) : null}
      </div>

      {notice ? <p className="courier-note good-note">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p> : null}
      {error ? <p className="error">{error}</p> : null}
      {(data?.errors || []).map((item) => <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>)}
      {bulkOpen ? <BulkPanel store={store} onSaved={saved} /> : null}
      {historyOpen ? <History store={store} version={version} /> : null}
      <div className="table-wrap report-table" hidden={!data && loading}>
        {!data ? (loading ? null : <div className="loading">Product costs could not be loaded.</div>) : !rows.length ? <div className="loading">No products match these filters.</div> : (
          <table>
            <thead>
              <tr>
                {editable ? <th className="check-cell"><input type="checkbox" aria-label="Select all products on this page" checked={allOnPage} onChange={(e) => togglePage(e.target.checked)} /></th> : null}
                <th>Product</th>
                <th>SKU</th>
                <th>Supplier</th>
                {shown.map((id) => <th key={id}><span className={`pill ${id}`}>{NAMES[id]}</span></th>)}
                {editable ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  {editable ? <td className="check-cell"><input type="checkbox" aria-label={`Select ${row.sku || row.name}`} checked={selected.has(row.key)} onChange={() => toggle(row)} /></td> : null}
                  <td>
                    <div className="cost-product">
                      {row.image ? <img className="thumb" src={row.image} alt="" loading="lazy" /> : <span className="thumb" />}
                      <div><div>{row.name}</div>{row.brand ? <span className="muted">{row.brand}</span> : null}</div>
                    </div>
                  </td>
                  <td>{row.sku || '—'}</td>
                  <td>{row.suppliers.join(', ') || <span className="muted">—</span>}</td>
                  {shown.map((id) => <td key={id}><CostCell side={row[id]} /></td>)}
                  {editable ? <td><button className="btn tiny" type="button" onClick={() => setEditing([row])}>Edit cost</button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="pager" hidden={!data}>
        <button className="btn" type="button" disabled={!data || data.page <= 1 || loading} onClick={() => setPage(data.page - 1)}>Previous</button>
        <span>Page {data?.page || 1} of {data?.totalPages || 1} · {data?.total || 0} products</span>
        <button className="btn" type="button" disabled={!data || data.page >= data.totalPages || loading} onClick={() => setPage(data.page + 1)}>Next</button>
      </div>

      {editing ? <CostModal rows={editing} store={store} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </Shell>
  );
}
