'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import Shell from '@/components/Shell';
import { useCanEdit } from '@/components/Access';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { money, when } from '@/lib/format';

const NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const IDS = ['store1920', 'hamody'];
const FIELDS = [
  ['name', 'Supplier name'],
  ['company', 'Company'],
  ['contactName', 'Contact person'],
  ['phone', 'Phone'],
  ['email', 'Email'],
  ['trn', 'TRN'],
  ['address', 'Address'],
  ['city', 'City'],
  ['country', 'Country'],
];
const EMPTY = { ...Object.fromEntries(FIELDS.map(([f]) => [f, ''])), notes: '', isActive: true };
const SORTS = [
  { value: 'products', label: 'Most products' },
  { value: 'value', label: 'Highest stock value' },
  { value: 'units', label: 'Most units' },
  { value: 'low', label: 'Most low stock' },
  { value: 'name', label: 'Name' },
];

const count = (value) => Number(value || 0).toLocaleString('en-US');
const cash = (value) => `AED ${Math.round(Number(value || 0)).toLocaleString('en-US')}`;
const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;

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

function useEscape(onClose, disabled) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !disabled) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, disabled]);
}

function firstPhone(value) {
  const match = String(value).match(/\+?\d[\d\s\-()]{6,}/);
  return match ? match[0].replace(/[^\d+]/g, '') : '';
}
const firstEmail = (value) => String(value).match(/[^\s@,;:]+@[^\s@,;:]+\.[^\s@,;:]+/)?.[0] || '';

function Email({ value }) {
  const email = firstEmail(value);
  return email ? <a href={`mailto:${email}`}>{value}</a> : <span>{value}</span>;
}

function Phone({ value }) {
  if (!value) return null;
  const phone = firstPhone(value);
  if (!phone) return <span>{value}</span>;
  let digits = phone.replace(/\D/g, '').replace(/^00/, '');
  if (/^05\d{8}$/.test(digits)) digits = `971${digits.slice(1)}`;
  return (
    <span className="sup-contact">
      <a href={`tel:${phone}`}>{value}</a>
      {digits.length >= 8 && !digits.startsWith('0') ? <a className="sup-wa" href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer">WhatsApp</a> : null}
    </span>
  );
}

function EditModal({ supplier, onClose, onSaved }) {
  const initial = supplier ? supplier.details : EMPTY;
  const existing = supplier ? IDS.filter((id) => supplier[id]) : [];
  const [form, setForm] = useState(() => ({ ...initial }));
  const [store, setStore] = useState(() => (existing.length === 1 ? existing[0] : 'all'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEscape(onClose, saving);

  const targets = store === 'all' ? IDS : [store];
  const creating = targets.filter((id) => !supplier?.[id]);
  const changes = Object.fromEntries(Object.keys(EMPTY)
    .filter((k) => (k === 'isActive' ? form[k] !== initial[k] : String(form[k]).trim() !== String(initial[k]).trim()))
    .map((k) => [k, form[k]]));
  const dirty = Object.keys(changes).length > 0 || creating.length > 0;

  async function save(event) {
    event.preventDefault();
    if (!form.name.trim()) { setError('Enter a supplier name.'); return; }
    setSaving(true);
    setError('');
    try {
      const result = await api('/api/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: true,
          store,
          ids: Object.fromEntries(existing.map((id) => [id, supplier[id].id])),
          original: supplier?.name || '',
          fields: changes,
          base: form,
        }),
      });
      onSaved(result);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose(); }}>
      <form className="send-card inv-modal" role="dialog" aria-modal="true" aria-labelledby="sup-edit-title" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="inv-modal-head">
          <div>
            <p className="send-kicker">Supplier</p>
            <h2 id="sup-edit-title">{supplier ? supplier.name : 'Add supplier'}</h2>
          </div>
          <button className="btn ghost tiny" type="button" disabled={saving} onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="inv-modal-body">
          <div className="order-filter-group">
            <span>Save to</span>
            <FilterChips value={store} onChange={setStore} options={[{ value: 'all', label: 'Both stores' }, ...IDS.map((id) => ({ value: id, label: NAMES[id] }))]} />
            {supplier && creating.length ? <small className="muted">This supplier will be added to {creating.map((id) => NAMES[id]).join(' and ')}.</small> : null}
          </div>
          <div className="inv-grid">
            {FIELDS.map(([field, label]) => (
              <label key={field} className="order-filter-group">
                {label}
                <input autoFocus={field === 'name' && !supplier} type="text"
                  value={form[field]} maxLength={300} onChange={(e) => setForm({ ...form, [field]: e.target.value })} />
              </label>
            ))}
          </div>
          <label className="order-filter-group">
            Notes
            <textarea rows={3} maxLength={2000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          <label className="inv-check">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Active supplier
          </label>
          {supplier && changes.name && supplier.stats.products ? <p className="muted">Renaming also updates the supplier name on its {plural(supplier.stats.products, 'product')}.</p> : null}
        </div>
        {error ? <p className="error">{error}</p> : null}
        <div className="row-actions inv-modal-foot">
          <button className="btn" type="submit" disabled={saving || !dirty || !form.name.trim()}>{saving ? 'Saving…' : 'Save supplier'}</button>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function SupplierProducts({ name }) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let ignore = false;
    setError('');
    api(`/api/inventory?${new URLSearchParams({ supplier: name, filter, sort: 'stock_asc', page: String(page) })}`)
      .then((payload) => { if (!ignore) setData(payload); })
      .catch((err) => { if (!ignore) setError(err.message); });
    return () => { ignore = true; };
  }, [name, filter, page]);

  return (
    <div className="inv-history">
      <div className="report-head">
        <FilterChips value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[
          { value: 'all', label: 'All' }, { value: 'low', label: 'Low' }, { value: 'out', label: 'Out' }, { value: 'in', label: 'In stock' },
        ]} />
        <Link className="btn tiny ghost" href={`/inventory?supplier=${encodeURIComponent(name)}`}>Open in Inventory</Link>
      </div>
      {error ? <p className="error">{error}</p> : null}
      <div className="table-wrap report-table">
        {!data ? <div className="loading">Loading products…</div> : !data.rows.length ? <div className="loading">No products here.</div> : (
          <table>
            <thead><tr><th>Product</th><th>SKU</th><th>Stock</th><th>Cost</th><th>Price</th></tr></thead>
            <tbody>
              {data.rows.map((row) => {
                const side = row.store1920 || row.hamody;
                return (
                  <tr key={row.key}>
                    <td className="report-name">{row.name}</td>
                    <td>{row.sku || '—'}</td>
                    <td><span className={`status ${row.status === 'in' ? 'ok' : row.status === 'low' ? 'warn' : 'bad'}`}>{count(row.stock)}</span></td>
                    <td>{side.cost ? money(side.cost) : '—'}</td>
                    <td>{money(side.price)}</td>
                  </tr>
                );
              })}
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
    </div>
  );
}

function DetailModal({ supplier, onClose, onEdit }) {
  const [tab, setTab] = useState('details');
  useEscape(onClose, false);
  const d = supplier.details;
  const s = supplier.stats;
  const differences = supplier.store1920 && supplier.hamody
    ? [...FIELDS, ['notes', 'Notes']].filter(([f]) => supplier.store1920[f] && supplier.hamody[f] && supplier.store1920[f].toLowerCase() !== supplier.hamody[f].toLowerCase())
    : [];
  const rows = [
    ['Company', d.company],
    ['Contact person', d.contactName],
    ['Phone', d.phone && <Phone value={d.phone} />],
    ['Email', d.email && <Email value={d.email} />],
    ['TRN', d.trn],
    ['Address', [d.address, d.city, d.country].filter(Boolean).reduce((out, part) => (out.toLowerCase().includes(part.toLowerCase()) ? out : [out, part].filter(Boolean).join(', ')), '')],
    ['Notes', d.notes],
  ];

  return (
    <div className="send-overlay" onClick={onClose}>
      <div className="send-card inv-modal" role="dialog" aria-modal="true" aria-labelledby="sup-title" onClick={(e) => e.stopPropagation()}>
        <div className="inv-modal-head">
          <span className="sup-avatar">{supplier.name.slice(0, 1).toUpperCase()}</span>
          <div>
            <p className="send-kicker">Supplier details</p>
            <h2 id="sup-title">{supplier.name}</h2>
            <div className="sup-tags">
              <span className={`status ${d.isActive ? 'ok' : 'bad'}`}>{d.isActive ? 'Active' : 'Inactive'}</span>
              {IDS.filter((id) => supplier[id]).map((id) => <span key={id} className={`pill ${id}`}>{NAMES[id]}</span>)}
              {!supplier.saved ? <span className="status warn">No supplier record</span> : null}
            </div>
          </div>
          <button className="btn ghost tiny" type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="sup-kpis">
          <div><span>Products</span><b>{count(s.products)}</b></div>
          <div><span>Units in stock</span><b>{count(s.units)}</b></div>
          <div><span>Low / out</span><b>{count(s.low)} / {count(s.out)}</b></div>
          <div><span>Stock value</span><b>{cash(s.costValue)}</b></div>
        </div>
        <FilterChips value={tab} onChange={setTab} options={[{ value: 'details', label: 'Details' }, { value: 'products', label: `Products (${count(s.products)})` }]} />
        <div className="inv-modal-body">
          {tab === 'details' ? (
            <>
              <dl className="sup-list">
                {rows.map(([label, value]) => (
                  <div key={label}><dt>{label}</dt><dd>{value || <span className="muted">Not added</span>}</dd></div>
                ))}
                <div><dt>Listings</dt><dd>Store1920 {count(s.store1920)} · Hamody {count(s.hamody)}</dd></div>
                <div><dt>Retail value</dt><dd>{cash(s.retailValue)}</dd></div>
                <div><dt>Units sold</dt><dd>{count(s.sold)}</dd></div>
                <div><dt>Brands</dt><dd>{supplier.brands.length ? supplier.brands.slice(0, 12).join(', ') + (supplier.brands.length > 12 ? ` and ${supplier.brands.length - 12} more` : '') : <span className="muted">—</span>}</dd></div>
                <div><dt>Last updated</dt><dd>{when(supplier.updatedAt)}</dd></div>
              </dl>
              {differences.length ? (
                <div className="inv-preview">
                  <span>Different on Hamody</span>
                  {differences.map(([f, label]) => <small key={f}>{label}: {supplier.hamody[f]}</small>)}
                </div>
              ) : null}
            </>
          ) : <SupplierProducts name={supplier.name} />}
        </div>
        <div className="row-actions inv-modal-foot">
          {onEdit ? <button className="btn" type="button" onClick={onEdit}>{supplier.saved ? 'Edit details' : 'Add details'}</button> : null}
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export default function SuppliersPage() {
  const editable = useCanEdit();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [q, setQ] = useState('');
  const [store, setStore] = useState('all');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('products');
  const [open, setOpen] = useState('');
  const [editing, setEditing] = useState(null);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  async function load(refresh = false) {
    setLoading(true);
    setError('');
    try {
      const payload = await loadWithProgress(`/api/suppliers${refresh ? '?refresh=1' : ''}`);
      if (payload) setData(payload);
    } catch (err) {
      failProgress();
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const url = new URL(window.location.href);
    const linked = url.searchParams.get('open');
    if (linked) {
      setOpen(linked.trim().toLowerCase());
      url.searchParams.delete('open');
      setTimeout(() => window.history.replaceState(null, '', url.pathname + url.search), 0);
    }
  }, []);

  const all = data?.suppliers || [];
  const scoped = useMemo(() => all.filter((s) => store === 'all' || s[store]), [all, store]);
  const missingContact = (s) => !s.details.phone && !s.details.email;
  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = scoped.filter((s) => {
      if (filter === 'active' && !s.details.isActive) return false;
      if (filter === 'inactive' && s.details.isActive) return false;
      if (filter === 'missing' && !missingContact(s)) return false;
      if (filter === 'low' && !(s.stats.low || s.stats.out)) return false;
      if (!query) return true;
      return [...Object.values(s.details), ...s.brands].join(' ').toLowerCase().includes(query);
    });
    const by = {
      products: (a, b) => b.stats.products - a.stats.products,
      value: (a, b) => b.stats.costValue - a.stats.costValue,
      units: (a, b) => b.stats.units - a.stats.units,
      low: (a, b) => (b.stats.low + b.stats.out) - (a.stats.low + a.stats.out),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sort];
    return [...list].sort((a, b) => by(a, b) || a.name.localeCompare(b.name));
  }, [scoped, q, filter, sort]);

  const current = all.find((s) => s.key === open);
  const total = (field) => scoped.reduce((sum, s) => sum + s.stats[field], 0);

  function saved(result) {
    setEditing(null);
    setOpen(result.name.toLowerCase());
    setNotice(`Saved ${result.name}.${result.renamed ? ` Updated ${plural(result.renamed, 'product listing')}.` : ''}`);
    load();
  }

  return (
    <Shell
      title="Suppliers"
      subtitle="Contact details, products, and stock for every supplier."
      actions={(
        <>
          <button className="btn ghost" type="button" disabled={loading} onClick={() => load(true)}>Refresh</button>
          <a className="btn ghost" href="/api/suppliers?format=xlsx">Export Excel</a>
          {editable ? <button className="btn" type="button" onClick={() => setEditing({ supplier: null })}>+ Add supplier</button> : null}
        </>
      )}
    >
      <LoadProgress progress={progress} />
      <div className="stats report-stats">
        <div className="stat blue"><span>Suppliers</span><b>{data ? count(scoped.length) : '—'}</b><small>{data ? `${count(scoped.filter((s) => s.details.isActive).length)} active` : ' '}</small></div>
        <div className="stat teal"><span>Products supplied</span><b>{data ? count(total('products')) : '—'}</b><small>{data ? `${count(total('units'))} units in stock` : ' '}</small></div>
        <div className="stat violet"><span>Stock value</span><b>{data ? cash(total('costValue')) : '—'}</b><small>At cost</small></div>
        <div className="stat orange"><span>Missing contact</span><b>{data ? count(scoped.filter(missingContact).length) : '—'}</b><small>No phone or email</small></div>
      </div>

      <div className="manifest-filters">
        <label className="cost-search">
          Search
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Supplier, contact, phone, email, city, or brand" />
        </label>
        <div className="order-filter-group">
          <span>Store</span>
          <FilterChips value={store} onChange={setStore} options={[{ value: 'all', label: 'All stores' }, ...IDS.map((id) => ({ value: id, label: NAMES[id] }))]} />
        </div>
        <div className="order-filter-group">
          <span>Show</span>
          <FilterChips value={filter} onChange={setFilter} options={[
            { value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' },
            { value: 'missing', label: 'Missing contact' }, { value: 'low', label: 'Needs restock' },
          ]} />
        </div>
        <div className="order-filter-group report-select">
          <span>Sort by</span>
          <DropDown ariaLabel="Sort by" value={sort} onChange={setSort} options={SORTS} />
        </div>
        {q || store !== 'all' || filter !== 'all' ? <button className="btn ghost" type="button" onClick={() => { setQ(''); setStore('all'); setFilter('all'); }}>Clear filters</button> : null}
      </div>

      {notice ? <p className="courier-note good-note">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p> : null}
      {error ? <p className="error">{error}</p> : null}
      {(data?.errors || []).map((item) => <p className="error" key={item.storeId}>{NAMES[item.storeId] || item.storeId}: {item.error}</p>)}
      {data?.unassigned ? <p className="sup-note muted">{plural(data.unassigned, 'product')} {data.unassigned === 1 ? 'has' : 'have'} no supplier. <Link className="inv-link" href="/inventory?supplier=__none">View in Inventory</Link></p> : null}
      <div className="table-wrap report-table" hidden={!data && !error}>
        {!data ? (error ? <div className="loading">Suppliers could not be loaded.</div> : null) : !rows.length ? <div className="loading">No suppliers match these filters.</div> : (
          <table className="sup-table">
            <thead>
              <tr><th>Supplier</th><th>Contact</th><th>Location</th><th>TRN</th><th>Stores</th><th>Products</th><th>Stock</th><th>Value</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const d = s.details;
                return (
                  <tr key={s.key}>
                    <td>
                      <div className="sup-name">
                        <span className="sup-avatar small">{s.name.slice(0, 1).toUpperCase()}</span>
                        <div>
                          <button type="button" className="inv-name" onClick={() => setOpen(s.key)}>{s.name}</button>
                          <span className="muted">{[d.company !== s.name ? d.company : '', d.isActive ? '' : 'Inactive', s.saved ? '' : 'No record'].filter(Boolean).join(' · ')}</span>
                        </div>
                      </div>
                    </td>
                    <td className="sup-cell">
                      {d.contactName ? <div>{d.contactName}</div> : null}
                      {d.phone ? <div>{firstPhone(d.phone) ? <a href={`tel:${firstPhone(d.phone)}`}>{d.phone}</a> : d.phone}</div> : null}
                      {d.email ? <div><Email value={d.email} /></div> : null}
                      {!d.contactName && missingContact(s) ? <span className="muted">Not added</span> : null}
                    </td>
                    <td className="sup-cell">{[d.city, d.country].filter(Boolean).join(', ') || <span className="muted">—</span>}</td>
                    <td>{d.trn || <span className="muted">—</span>}</td>
                    <td><div className="sup-tags">{IDS.filter((id) => s[id]).map((id) => <span key={id} className={`pill ${id}`}>{NAMES[id]}</span>)}</div></td>
                    <td>{count(s.stats.products)}</td>
                    <td className="sup-cell">
                      <div>{count(s.stats.units)} units</div>
                      {s.stats.low || s.stats.out ? <span className="muted">{count(s.stats.low)} low · {count(s.stats.out)} out</span> : null}
                    </td>
                    <td>{s.stats.costValue ? cash(s.stats.costValue) : <span className="muted">—</span>}</td>
                    <td><button className="btn tiny ghost" type="button" onClick={() => setOpen(s.key)}>Details</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {current && !editing ? <DetailModal supplier={current} onClose={() => setOpen('')} onEdit={editable ? () => setEditing({ supplier: current }) : null} /> : null}
      {editing ? <EditModal supplier={editing.supplier} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </Shell>
  );
}
