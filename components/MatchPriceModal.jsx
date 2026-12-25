'use client';

import { useEffect, useState } from 'react';
import { money } from '@/lib/format';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

function otherStore(storeId) {
  return storeId === 'store1920' ? 'hamody' : 'store1920';
}

export default function MatchPriceModal({
  title,
  items,
  scope = 'selected',
  filters,
  countLabel,
  defaultSource = 'store1920',
  onClose,
  onDone,
}) {
  const [sourceStore, setSourceStore] = useState(defaultSource === 'hamody' ? 'hamody' : 'store1920');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const itemsKey = JSON.stringify(items || []);
  const filtersKey = JSON.stringify(filters || {});

  useEffect(() => {
    let ignore = false;
    async function loadPreview() {
      setLoading(true);
      setError('');
      setPreview(null);
      const response = await fetch('/api/product/match-price', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preview: true,
          scope,
          sourceStore,
          items: JSON.parse(itemsKey),
          filters: JSON.parse(filtersKey),
        }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (ignore) return;
      setLoading(false);
      if (!response.ok) {
        setError(payload.error || 'Could not preview the price match');
        return;
      }
      setPreview(payload);
    }
    loadPreview();
    return () => { ignore = true; };
  }, [sourceStore, scope, itemsKey, filtersKey]);

  async function confirmMatch() {
    setSaving(true);
    setError('');
    const response = await fetch('/api/product/match-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: true,
        scope,
        sourceStore,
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
      setError(payload.error || 'Could not match prices');
      return;
    }
    const targetName = STORE_NAMES[otherStore(sourceStore)];
    onDone?.(`Matched ${payload.updated || 0} ${targetName} prices to ${STORE_NAMES[sourceStore]}.`, payload);
  }

  const targetStore = otherStore(sourceStore);

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose?.(); }}>
      <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="match-price-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Same price</p>
        <h2 id="match-price-title">{title || 'Make the prices the same'}</h2>
        <p className="muted">{countLabel || 'Choose which store price to keep. The other store gets that sale price and regular price.'}</p>
        <div className="tabs filter-chips">
          {['store1920', 'hamody'].map((storeId) => (
            <button
              key={storeId}
              type="button"
              className={sourceStore === storeId ? 'active' : ''}
              disabled={saving}
              onClick={() => setSourceStore(storeId)}
            >
              Use {STORE_NAMES[storeId]} price
            </button>
          ))}
        </div>
        <p className="send-note">
          {STORE_NAMES[targetStore]} will get the same price as {STORE_NAMES[sourceStore]}.
        </p>
        {loading ? <p className="muted">Checking prices…</p> : null}
        {preview ? (
          <div className="bulk-samples">
            <div>
              <span>{preview.count} {preview.count === 1 ? 'product' : 'products'}</span>
              <span>{STORE_NAMES[preview.targetStore]}</span>
            </div>
            {(preview.samples || []).map((sample) => (
              <div key={`${sample.sku}-${sample.name}`}>
                <span>{sample.name || sample.sku || 'Product'}</span>
                <span>{money(sample.from)} → {money(sample.price)}</span>
              </div>
            ))}
          </div>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
          <button className="btn" type="button" disabled={saving || loading || !preview} onClick={confirmMatch}>
            {saving ? 'Saving…' : `Make ${STORE_NAMES[targetStore]} the same`}
          </button>
        </div>
      </div>
    </div>
  );
}
