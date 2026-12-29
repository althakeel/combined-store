'use client';

import { useState } from 'react';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

export default function AutofillModal({
  items,
  countLabel,
  onClose,
  onDone,
}) {
  const [target, setTarget] = useState('both');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const products = Array.isArray(items) ? items : [];

  async function confirmFill() {
    if (running) return;
    setRunning(true);
    setError('');
    let updated = 0;
    const errors = [];

    for (let index = 0; index < products.length; index += 1) {
      const product = products[index];
      setProgress(`Auto-filling ${index + 1} of ${products.length}: ${product.name || product.sku || 'Product'}`);
      const targets = target === 'row'
        ? product.listings
        : (product.listings || []);
      const response = await fetch('/api/product/ai-autofill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: true,
          targets: target === 'row'
            ? targets.filter((item) => item.storeId === product.storeId).slice(0, 1)
            : targets.slice(0, 2),
        }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        errors.push(payload.error || `${product.name || 'Product'} failed`);
        continue;
      }
      updated += payload.updated || 0;
    }

    setRunning(false);
    setProgress('');
    if (!updated) {
      setError(errors[0] || 'AI auto-fill failed');
      return;
    }
    onDone?.(
      errors.length
        ? `AI auto-filled ${updated} listing${updated === 1 ? '' : 's'}. ${errors.length} failed.`
        : `AI auto-filled ${updated} listing${updated === 1 ? '' : 's'}.`,
      { updated, errors },
    );
  }

  return (
    <div className="send-overlay" onClick={() => { if (!running) onClose?.(); }}>
      <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="autofill-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">AI Auto Fill</p>
        <h2 id="autofill-title">Fill product details from the images</h2>
        <p className="muted">{countLabel || `${products.length} selected products`}</p>
        <p className="send-note">
          AI reads up to 12 images of each product and writes English and Arabic name, description, specs, and SEO. SKU, price, and stock stay the same. Existing titles and descriptions can be replaced.
        </p>
        <div className="tabs filter-chips">
          <button type="button" className={target === 'both' ? 'active' : ''} disabled={running} onClick={() => setTarget('both')}>Both stores</button>
          <button type="button" className={target === 'row' ? 'active' : ''} disabled={running} onClick={() => setTarget('row')}>This store listing</button>
        </div>
        <p className="send-note">
          {target === 'both'
            ? 'If the same SKU is on both stores, both listings get the new details.'
            : `Only the selected ${STORE_NAMES[products[0]?.storeId] || 'store'} listing is updated.`}
        </p>
        <div className="bulk-samples">
          {products.slice(0, 4).map((product) => (
            <div key={`${product.storeId}-${product.productId}`}>
              <span className={`pill ${product.storeId}`}>{STORE_NAMES[product.storeId]}</span>
              <span>{product.name || product.sku || 'Product'}</span>
            </div>
          ))}
        </div>
        {progress ? <p className="muted">{progress}</p> : null}
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={running} onClick={onClose}>Cancel</button>
          <button className="btn" type="button" disabled={running || !products.length} onClick={confirmFill}>
            {running ? 'Auto filling…' : 'Start AI Auto Fill'}
          </button>
        </div>
      </div>
    </div>
  );
}
