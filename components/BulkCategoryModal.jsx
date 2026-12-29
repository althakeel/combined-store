'use client';

import { useState } from 'react';
import DropDown, { MultiDropDown } from '@/components/DropDown';

export const NO_CATEGORY = { value: '__none__', label: 'No category' };

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

const TARGETS = [
  { value: 'both', label: 'Both stores' },
  { value: 'store1920', label: 'Store1920 only' },
  { value: 'hamody', label: 'Hamody only' },
];

const MODES = [
  { value: 'add', label: 'Add', pick: 'Categories to add', note: 'Keeps the current categories and adds these, along with their parent categories.' },
  { value: 'replace', label: 'Replace', pick: 'New categories', note: 'Removes every current category and sets these, along with their parent categories.' },
  { value: 'remove', label: 'Remove', pick: 'Categories to remove', note: 'Removes these and their subcategories. Parent categories stay. Use Replace to move products somewhere else.' },
];

export function categoryOptions(categories) {
  return (categories || []).map((item) => ({
    value: item.value,
    label: item.label,
    hint: [
      item.path,
      item.stores.length === 1 ? `${STORE_NAMES[item.stores[0]]} only` : '',
      item.active ? '' : 'Inactive',
    ].filter(Boolean).join(' · '),
  }));
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function Chips({ options, value, onChange, disabled }) {
  return (
    <div className="tabs filter-chips">
      {options.map((item) => (
        <button key={item.value} type="button" disabled={disabled || item.disabled} aria-pressed={value === item.value} className={value === item.value ? 'active' : ''} onClick={() => onChange(item.value)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

export default function BulkCategoryModal({ categories, scope: initialScope, items, filters, filteredCount, onClose, onDone }) {
  const [scope, setScope] = useState(() => {
    if (initialScope === 'filtered') return 'filtered';
    return items.length ? 'selected' : 'category';
  });
  const [sourceCategory, setSourceCategory] = useState(filters.category || '');
  const [target, setTarget] = useState(STORE_NAMES[filters.store] ? filters.store : 'both');
  const [mode, setMode] = useState('add');
  const [chosen, setChosen] = useState([]);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const current = MODES.find((item) => item.value === mode);
  const options = categoryOptions(categories);
  const pickable = categoryOptions(categories.filter((item) => (target === 'both' || item.stores.includes(target)) && (mode === 'remove' || item.active)));
  const picked = chosen.filter((value) => pickable.some((item) => item.value === value));
  const ready = picked.length > 0 && (scope !== 'category' || Boolean(sourceCategory));

  const change = (setter) => (value) => {
    setter(value);
    setPreview(null);
    setError('');
  };

  async function send(isPreview) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/product/bulk-category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preview: isPreview,
          confirm: !isPreview,
          expected: preview?.changed,
          scope,
          sourceCategory,
          target,
          mode,
          categories: picked,
          items: scope === 'selected' ? items : [],
          filters,
        }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not update categories');
      if (isPreview) setPreview(payload);
      else onDone(`Updated categories on ${plural(payload.changed, 'listing')}.`, payload);
    } catch (err) {
      setPreview(null);
      setError(err.message || 'Could not update categories');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!busy) onClose(); }}>
      <div className="send-card send-card-wide category-card" role="dialog" aria-modal="true" aria-labelledby="bulk-category-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Bulk categories</p>
        <h2 id="bulk-category-title">Edit categories</h2>

        <div className="category-field">
          <span>Products</span>
          <Chips
            disabled={busy}
            value={scope}
            onChange={change(setScope)}
            options={[
              { value: 'selected', label: `Selected (${items.length})`, disabled: !items.length },
              { value: 'filtered', label: `This filter (${filteredCount})`, disabled: !filteredCount },
              { value: 'category', label: 'A whole category' },
            ]}
          />
          {scope === 'category' ? (
            <>
              <DropDown searchable ariaLabel="Category to edit" placeholder="Choose the category these products are in" value={sourceCategory} onChange={change(setSourceCategory)} options={[NO_CATEGORY, ...options]} disabled={busy} />
              <small>Includes its subcategories and ignores the filters on the page. Only listings that are in this category change.</small>
            </>
          ) : null}
        </div>

        <div className="category-field">
          <span>Store</span>
          <Chips disabled={busy} value={target} onChange={change(setTarget)} options={TARGETS} />
        </div>

        <div className="category-field">
          <span>Change</span>
          <Chips disabled={busy} value={mode} onChange={change(setMode)} options={MODES} />
          <small>{current.note}</small>
        </div>

        <div className="category-field">
          <span>{current.pick}</span>
          <MultiDropDown ariaLabel={current.pick} placeholder="Choose categories" values={picked} onChange={change(setChosen)} options={pickable} />
        </div>

        {preview ? (
          <div className="category-preview" role="status">
            <b>{preview.changed ? `${plural(preview.changed, 'listing')} will change` : 'Nothing will change'}</b>
            <small>
              {[
                ...Object.entries(preview.byStore || {}).filter(([, count]) => count).map(([id, count]) => `${STORE_NAMES[id]}: ${count}`),
                preview.unchanged ? `${preview.unchanged} already as requested` : '',
              ].filter(Boolean).join(' · ')}
            </small>
            {(preview.warnings || []).map((warning) => <p className="error" key={warning}>{warning}</p>)}
            {(preview.samples || []).map((sample) => (
              <div key={`${sample.storeId}-${sample.id}`}>
                <span className={`pill ${sample.storeId}`}>{STORE_NAMES[sample.storeId]}</span>
                <span>{sample.name}<small>{sample.from} → {sample.to}</small></span>
              </div>
            ))}
          </div>
        ) : null}

        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          {preview ? (
            <button className="btn" type="button" disabled={busy || !preview.changed} onClick={() => send(false)}>
              {busy ? 'Saving…' : `Apply to ${plural(preview.changed, 'listing')}`}
            </button>
          ) : (
            <button className="btn" type="button" disabled={busy || !ready} onClick={() => send(true)}>
              {busy ? 'Checking…' : 'Review changes'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
