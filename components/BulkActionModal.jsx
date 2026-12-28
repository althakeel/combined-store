'use client';

import { useState } from 'react';

const TARGETS = [
  { value: 'both', label: 'Both stores', name: 'both stores' },
  { value: 'store1920', label: 'Store1920 only', name: 'Store1920' },
  { value: 'hamody', label: 'Hamody only', name: 'Hamody' },
];

export default function BulkActionModal({
  action,
  count,
  scopeLabel,
  scope,
  items,
  filters,
  onClose,
  onDone,
}) {
  const [target, setTarget] = useState(() => (['store1920', 'hamody'].includes(filters?.store) ? filters.store : 'both'));
  const storeLabel = TARGETS.find((item) => item.value === target).name;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const deleting = action === 'delete';

  async function confirmAction() {
    setSaving(true);
    setError('');
    const response = await fetch('/api/product/bulk-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: true,
        action,
        scope,
        target,
        items,
        filters,
      }),
    });
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    const payload = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setError(payload.error || (deleting ? 'Could not delete products' : 'Could not draft products'));
      return;
    }
    const changed = deleting ? payload.deleted : payload.drafted;
    onDone?.(
      deleting
        ? `Deleted ${changed || 0} listings from ${storeLabel}.`
        : `Drafted ${changed || 0} listings on ${storeLabel}.`,
      payload,
    );
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose?.(); }}>
      <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="bulk-action-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">{deleting ? 'Bulk delete' : 'Bulk draft'}</p>
        <h2 id="bulk-action-title">{deleting ? `Delete ${count} products?` : `Draft ${count} products?`}</h2>
        <p className="muted">{scopeLabel}. Choose which store to change.</p>
        <div className="tabs filter-chips">
          {TARGETS.map((item) => (
            <button key={item.value} type="button" className={target === item.value ? 'active' : ''} onClick={() => setTarget(item.value)}>{item.label}</button>
          ))}
        </div>
        <p className="send-note">
          {deleting ? `This removes these products from ${storeLabel}.` : `This unpublishes these products on ${storeLabel}.`}
        </p>
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button className={`btn ${deleting ? 'danger' : ''}`} type="button" disabled={saving} onClick={confirmAction}>
            {saving ? (deleting ? 'Deleting…' : 'Drafting…') : deleting ? 'Delete products' : 'Draft products'}
          </button>
        </div>
      </div>
    </div>
  );
}
