'use client';

import { useState } from 'react';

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
  const [target, setTarget] = useState('row');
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
    const storeLabel = target === 'both' ? 'both stores' : target === 'other' ? 'the other store' : 'this store listing';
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
        <p className="muted">{scopeLabel}. Choose this listing, the other store, or both stores.</p>
        <div className="tabs filter-chips">
          <button type="button" className={target === 'row' ? 'active' : ''} onClick={() => setTarget('row')}>This store listing</button>
          <button type="button" className={target === 'other' ? 'active' : ''} onClick={() => setTarget('other')}>Other store only</button>
          <button type="button" className={target === 'both' ? 'active' : ''} onClick={() => setTarget('both')}>Both stores</button>
        </div>
        <p className="send-note">
          {deleting
            ? target === 'both'
              ? 'This removes the matched listings from Store1920 and Hamody.'
              : target === 'other'
                ? 'This removes the matching listing on the other store only.'
                : 'This removes the selected store listing only.'
            : target === 'both'
              ? 'This unpublishes the matched listings on Store1920 and Hamody.'
              : target === 'other'
                ? 'This unpublishes the matching listing on the other store only.'
                : 'This unpublishes the selected store listing only.'}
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
