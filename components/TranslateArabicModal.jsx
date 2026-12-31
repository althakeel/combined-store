'use client';

import { useState } from 'react';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

export default function TranslateArabicModal({
  items,
  countLabel,
  onClose,
  onDone,
}) {
  const [target, setTarget] = useState('both');
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const products = Array.isArray(items) ? items : [];

  async function confirmTranslate() {
    if (running) return;
    setRunning(true);
    setError('');
    let updated = 0;
    let skipped = 0;
    const errors = [];

    for (let index = 0; index < products.length; index += 1) {
      const product = products[index];
      setProgress(`Translating ${index + 1} of ${products.length}: ${product.name || product.sku || 'Product'}`);
      const listings = target === 'row'
        ? (product.listings || []).filter((item) => item.storeId === product.storeId).slice(0, 1)
        : (product.listings || []).slice(0, 2);
      for (const listing of listings) {
        const response = await fetch('/api/product/translate-arabic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirm: true,
            onlyMissing,
            targets: [listing],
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
        skipped += payload.skipped || 0;
        if (payload.errors?.length) errors.push(payload.errors[0].error);
      }
    }

    setRunning(false);
    setProgress('');
    if (!updated && !skipped) {
      setError(errors[0] || 'Arabic translation failed');
      return;
    }
    const parts = [];
    if (updated) parts.push(`Translated ${updated} listing${updated === 1 ? '' : 's'} to Arabic.`);
    if (skipped) parts.push(`${skipped} already had Arabic and ${onlyMissing ? 'were left as they are' : 'had nothing new to translate'}.`);
    if (errors.length) parts.push(`${errors.length} failed.`);
    onDone?.(parts.join(' '), { updated, skipped, errors });
  }

  return (
    <div className="send-overlay" onClick={() => { if (!running) onClose?.(); }}>
      <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="translate-arabic-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Arabic translation</p>
        <h2 id="translate-arabic-title">Translate selected products to Arabic</h2>
        <p className="muted">{countLabel || `${products.length} selected products`}</p>
        <p className="send-note">
          This writes proper Arabic from the English name, brand, descriptions, specs, A+ content, and prices. English text stays as it is.
        </p>
        <div className="tabs filter-chips">
          <button type="button" className={target === 'both' ? 'active' : ''} disabled={running} onClick={() => setTarget('both')}>Both stores</button>
          <button type="button" className={target === 'row' ? 'active' : ''} disabled={running} onClick={() => setTarget('row')}>This store listing</button>
        </div>
        <div className="translate-mode" role="radiogroup" aria-label="Arabic that is already filled">
          <b>Arabic that is already filled</b>
          <label>
            <input type="radio" name="bulk-ar-mode" checked={onlyMissing} disabled={running} onChange={() => setOnlyMissing(true)} />
            Keep it, and fill only the empty Arabic
          </label>
          <label>
            <input type="radio" name="bulk-ar-mode" checked={!onlyMissing} disabled={running} onChange={() => setOnlyMissing(false)} />
            Replace it with a new translation
          </label>
        </div>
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
          <button className="btn" type="button" disabled={running || !products.length} onClick={confirmTranslate}>
            {running ? 'Translating…' : 'Translate to Arabic'}
          </button>
        </div>
      </div>
    </div>
  );
}
