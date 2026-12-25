'use client';

import { useState } from 'react';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

export default function DeleteProductModal({ product, listings, onClose, onDeleted }) {
  const available = (listings || []).filter((item) => item?.storeId && item?.productId);
  const both = available.some((item) => item.storeId === 'store1920') && available.some((item) => item.storeId === 'hamody');
  const [target, setTarget] = useState(both ? 'both' : (available[0]?.storeId || 'store1920'));
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function confirmDelete() {
    const chosen = target === 'both' ? available : available.filter((item) => item.storeId === target);
    if (!chosen.length) {
      setError('Choose a store to delete from.');
      return;
    }
    setDeleting(true);
    setError('');
    const response = await fetch('/api/product/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm: true,
        targets: chosen.map((item) => ({ storeId: item.storeId, productId: item.productId })),
      }),
    });
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    const payload = await response.json().catch(() => ({}));
    setDeleting(false);
    if (!response.ok) {
      setError(payload.error || 'Could not delete product');
      return;
    }
    const names = chosen.map((item) => STORE_NAMES[item.storeId]).join(' and ');
    onDeleted?.(`Deleted ${product?.name || 'product'} from ${names}.`, payload);
  }

  return (
    <div className="send-overlay" onClick={() => { if (!deleting) onClose?.(); }}>
      <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="delete-product-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Delete product</p>
        <h2 id="delete-product-title">Delete {product?.name || 'this product'}?</h2>
        <p className="muted">{product?.sku || 'No SKU'} · Choose both stores, Store1920 only, or Hamody only.</p>
        <div className="tabs filter-chips">
          {both ? <button type="button" className={target === 'both' ? 'active' : ''} onClick={() => setTarget('both')}>Both stores</button> : null}
          {available.some((item) => item.storeId === 'store1920') ? <button type="button" className={target === 'store1920' ? 'active' : ''} onClick={() => setTarget('store1920')}>Store1920 only</button> : null}
          {available.some((item) => item.storeId === 'hamody') ? <button type="button" className={target === 'hamody' ? 'active' : ''} onClick={() => setTarget('hamody')}>Hamody only</button> : null}
        </div>
        <p className="send-note">
          {target === 'both'
            ? 'This removes the matched listing from Store1920 and Hamody.'
            : `This removes the listing from ${STORE_NAMES[target] || 'the chosen store'} only.`}
        </p>
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={deleting} onClick={onClose}>Cancel</button>
          <button className="btn danger" type="button" disabled={deleting} onClick={confirmDelete}>
            {deleting ? 'Deleting…' : target === 'both' ? 'Delete from both stores' : `Delete from ${STORE_NAMES[target] || 'store'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
