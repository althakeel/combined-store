'use client';

import { useEffect, useMemo, useState } from 'react';
import Shell from '@/components/Shell';
import SendPriceModal from '@/components/SendPriceModal';
import ProductEditPanel from '@/components/ProductEditPanel';
import DropDown from '@/components/DropDown';
import { money } from '@/lib/format';
import { DEFAULT_COPY_OPTIONS, otherStoreId } from '@/lib/copyOptions';
import { previewSend, sendInBatches } from '@/lib/sendClient';

const EMPTY_RULE = { mode: 'keep', unit: 'percent', value: '' };

const STORE_NAMES = {
  store1920: 'Store1920',
  hamody: 'Hamody',
};

function otherStoreOf(storeId) {
  const id = storeId === 'store1920' ? 'hamody' : 'store1920';
  return { id, name: STORE_NAMES[id] };
}

function productKey(product) {
  return `${product.storeId}-${product.id}`;
}

function priceLabel(side) {
  if (side === 'higher') return 'Higher';
  if (side === 'lower') return 'Lower';
  if (side === 'same') return 'Same';
  return '';
}

function otherSideOf(side) {
  if (side === 'higher') return 'lower';
  if (side === 'lower') return 'higher';
  return side;
}

function listingFor(product, storeId) {
  if (product.storeId === storeId) {
    return {
      present: true,
      price: product.price,
      stockQuantity: product.stockQuantity,
      side: product.priceSide,
    };
  }
  if (product.otherStore) {
    return {
      present: true,
      price: product.otherStore.price,
      stockQuantity: product.otherStore.stockQuantity,
      side: otherSideOf(product.priceSide),
    };
  }
  return { present: false };
}

function listingsFromProduct(product) {
  const listings = [];
  if (product.storeId === 'store1920') listings.push({ storeId: 'store1920', productId: product.id });
  if (product.storeId === 'hamody') listings.push({ storeId: 'hamody', productId: product.id });
  if (product.otherStore?.id) {
    const otherId = product.storeId === 'store1920' ? 'hamody' : 'store1920';
    listings.push({ storeId: otherId, productId: product.otherStore.id });
  }
  return listings;
}

function priceGap(product) {
  if (!product.otherStore) return null;
  const left = Number(product.storeId === 'store1920' ? product.price : product.otherStore.price);
  const right = Number(product.storeId === 'hamody' ? product.price : product.otherStore.price);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return right - left;
}

export default function ProductsPage() {
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [stock, setStock] = useState('all');
  const [published, setPublished] = useState('all');
  const [priceCompare, setPriceCompare] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [sendingKey, setSendingKey] = useState('');
  const [pending, setPending] = useState(null);
  const [sendRule, setSendRule] = useState(EMPTY_RULE);
  const [copyOptions, setCopyOptions] = useState(DEFAULT_COPY_OPTIONS);
  const [sendFromStore, setSendFromStore] = useState('store1920');
  const [sendSku, setSendSku] = useState('');
  const [sendProgress, setSendProgress] = useState('');
  const [bulkSend, setBulkSend] = useState(null);
  const [selected, setSelected] = useState({});
  const [bulkScope, setBulkScope] = useState('selected');
  const [bulkTarget, setBulkTarget] = useState('row');
  const [bulkMode, setBulkMode] = useState('set');
  const [bulkUnit, setBulkUnit] = useState('amount');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editListings, setEditListings] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    const params = new URLSearchParams({
      store,
      q: search,
      stock,
      published,
      priceCompare,
      page: String(page),
      limit: '20',
    });
    fetch(`/api/products?${params}`)
      .then(async (response) => {
        if (response.status === 401) {
          window.location.href = '/login';
          return null;
        }
        return response.json();
      })
      .then((payload) => {
        if (!ignore && payload) setData(payload);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => { ignore = true; };
  }, [store, search, stock, published, priceCompare, page, reloadKey]);

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible') setReloadKey((value) => value + 1);
    }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const products = data?.products || [];
  const selectedProducts = useMemo(
    () => products.filter((product) => selected[productKey(product)]),
    [products, selected],
  );
  const pageSelected = products.length > 0 && products.every((product) => selected[productKey(product)]);

  function changeFilter(setter) {
    return (value) => {
      setter(value);
      setPage(1);
      setSelected({});
      setBulkPreview(null);
    };
  }

  function toggleProduct(product) {
    const key = productKey(product);
    setSelected((current) => ({ ...current, [key]: !current[key] }));
    setBulkPreview(null);
  }

  function togglePage() {
    if (pageSelected) {
      setSelected({});
    } else {
      const next = {};
      products.forEach((product) => { next[productKey(product)] = true; });
      setSelected(next);
    }
    setBulkPreview(null);
  }

  function resetSendForm(sku = '') {
    setSendRule(EMPTY_RULE);
    setCopyOptions({ ...DEFAULT_COPY_OPTIONS, targetSku: sku });
    setSendProgress('');
  }

  async function askToSend(product) {
    const sku = String(product.sku || '').trim();
    if (!sku) {
      setError('This product has no SKU, so it cannot be sent to the other store.');
      return;
    }
    setError('');
    setNotice('');
    setSendFromStore(product.storeId);
    resetSendForm(sku);
    setPending(product);
    try {
      const payload = await previewSend({
        scope: 'one',
        sku,
        fromStore: product.storeId,
        toStore: otherStoreId(product.storeId),
      });
      const item = payload.items?.[0];
      if (item) {
        setPending({
          ...product,
          name: item.name || product.name,
          price: item.price ?? product.price,
          imageCount: item.imageCount,
          supplierName: item.supplierName,
          brand: item.brand,
          costPrice: item.costPrice,
          variantCount: item.variantCount,
        });
      }
    } catch {
      // Keep the send popup open even if the preview counts fail.
    }
  }

  async function openSkuSend() {
    const sku = String(sendSku || '').trim();
    if (!sku) {
      setError('Enter a SKU to send one product.');
      return;
    }
    setSendingKey('preview');
    setError('');
    setNotice('');
    try {
      const payload = await previewSend({
        scope: 'one',
        sku,
        fromStore: sendFromStore,
        toStore: otherStoreId(sendFromStore),
      });
      if (!payload.count) {
        setError(`SKU ${sku} is already on ${STORE_NAMES[otherStoreId(sendFromStore)]}.`);
        return;
      }
      const item = payload.items[0];
      resetSendForm(sku);
      setPending({
        id: sku,
        storeId: sendFromStore,
        sku,
        name: item?.name || sku,
        price: item?.price || 0,
        imageCount: item?.imageCount,
        supplierName: item?.supplierName,
        brand: item?.brand,
        costPrice: item?.costPrice,
        variantCount: item?.variantCount,
      });
    } catch (err) {
      setError(err.message || 'Could not load that SKU');
    } finally {
      setSendingKey('');
    }
  }

  function sendItemFromProduct(product) {
    const other = otherStoreOf(product.storeId);
    return {
      sku: String(product.sku || '').trim(),
      name: product.name,
      price: product.price,
      fromStore: product.storeId,
      toStore: other.id,
      imageCount: product.imageCount,
      supplierName: product.supplierName,
      brand: product.brand,
      costPrice: product.costPrice,
      variantCount: product.variantCount,
    };
  }

  async function confirmSend() {
    if (!pending) return;
    const product = pending;
    const fromStore = product.storeId;
    const toStore = otherStoreId(fromStore);
    const sku = String(product.sku || '').trim();
    const key = product.id ? productKey(product) : sku;
    setSendingKey(key);
    setError('');
    setNotice('');
    try {
      const payload = await sendInBatches({
        body: {
          scope: 'one',
          sku,
          fromStore,
          toStore,
          priceRule: sendRule,
          copyOptions,
        },
      });
      const result = payload.result || {};
      setPending(null);
      setNotice(
        result.published
          ? `${copyOptions.targetSku || sku} is now on ${STORE_NAMES[toStore]} at ${money(result.price)}.`
          : `${copyOptions.targetSku || sku} was sent to ${STORE_NAMES[toStore]} as unpublished. Review the category or images there.`,
      );
      setReloadKey((value) => value + 1);
    } catch (err) {
      setError(err.message || `Could not send ${sku}`);
    } finally {
      setSendingKey('');
      setSendProgress('');
    }
  }

  async function openBulkSend(scope) {
    setError('');
    setNotice('');
    const fromStore = sendFromStore;
    const toStore = otherStoreId(fromStore);
    if (scope === 'selected') {
      const items = selectedProducts
        .filter((product) => product.sku && product.storeId === fromStore && !product.otherStore)
        .map(sendItemFromProduct);
      if (!items.length) {
        setError(`Select ${STORE_NAMES[fromStore]} products that are missing on ${STORE_NAMES[toStore]}.`);
        return;
      }
      resetSendForm();
      setBulkSend({ scope, items, count: items.length, fromStore, toStore });
      return;
    }
    setSendingKey('preview');
    try {
      const filters = scope === 'all'
        ? {}
        : { q: search, stock, published, priceCompare };
      const payload = await previewSend({
        scope: scope === 'all' ? 'all' : 'missing',
        fromStore,
        toStore,
        filters,
      });
      if (!payload.count) {
        setError(scope === 'all'
          ? `No ${STORE_NAMES[fromStore]} products left to send.`
          : 'No missing products in this filter.');
        return;
      }
      resetSendForm();
      setBulkSend({
        scope: scope === 'all' ? 'all' : 'missing',
        items: payload.items || [],
        count: payload.count,
        alreadyOnTarget: payload.alreadyOnTarget || 0,
        fromStore,
        toStore,
        filters,
      });
    } catch (err) {
      setError(err.message || 'Could not load products to send');
    } finally {
      setSendingKey('');
    }
  }

  async function confirmBulkSend() {
    if (!bulkSend) return;
    setSendingKey('bulk');
    setError('');
    setNotice('');
    try {
      const payload = await sendInBatches({
        body: {
          scope: bulkSend.scope,
          items: bulkSend.scope === 'selected' ? bulkSend.items : undefined,
          fromStore: bulkSend.fromStore,
          toStore: bulkSend.toStore,
          filters: bulkSend.filters,
          priceRule: sendRule,
          copyOptions,
        },
        onProgress: setSendProgress,
      });
      setBulkSend(null);
      setSelected({});
      setNotice(`Sent ${payload.sent || 0} products to ${STORE_NAMES[bulkSend.toStore]}.`);
      if (payload.errors?.length) setError(`${payload.errors.length} products could not be sent.`);
      setReloadKey((value) => value + 1);
    } catch (err) {
      setError(err.message || 'Could not send products');
    } finally {
      setSendingKey('');
      setSendProgress('');
    }
  }

  function bulkBody(preview) {
    return {
      preview,
      scope: bulkScope,
      target: bulkTarget,
      mode: bulkMode,
      unit: bulkMode === 'set' ? 'amount' : bulkUnit,
      value: Number(bulkValue),
      items: selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.id })),
      filters: { store, q: search, stock, published, priceCompare },
    };
  }

  async function previewBulk() {
    setError('');
    setNotice('');
    if (bulkScope === 'selected' && !selectedProducts.length) {
      setError('Select products, or switch bulk change to every product in this filter.');
      return;
    }
    if (bulkValue === '' || Number(bulkValue) < 0 || Number.isNaN(Number(bulkValue))) {
      setError('Enter a price amount of 0 or more.');
      return;
    }
    setBulkSaving(true);
    const response = await fetch('/api/product/bulk-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bulkBody(true)),
    });
    const payload = await response.json().catch(() => ({}));
    setBulkSaving(false);
    if (!response.ok) {
      setError(payload.error || 'Could not preview the price change');
      return;
    }
    setBulkPreview(payload);
  }

  async function applyBulk() {
    setBulkSaving(true);
    setError('');
    const response = await fetch('/api/product/bulk-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bulkBody(false)),
    });
    const payload = await response.json().catch(() => ({}));
    setBulkSaving(false);
    if (!response.ok) {
      setError(payload.error || 'Could not change prices');
      return;
    }
    setBulkPreview(null);
    setSelected({});
    setNotice(`Updated ${payload.updated || 0} store prices.`);
    if (payload.errors?.length) setError(`${payload.errors.length} prices could not be updated.`);
    setReloadKey((value) => value + 1);
  }

  const pendingOther = pending ? otherStoreOf(pending.storeId) : null;
  const bulkCountLabel = bulkScope === 'filtered'
    ? `${data?.total || 0} products in this filter`
    : `${selectedProducts.length} selected`;

  return (
    <Shell title="Products" subtitle="Store1920 and Hamody side by side. Filter the gap, then change prices or send a missing listing.">
      <div className="products-board catalog-board">
        <div className="catalog-toolbar">
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search name, SKU, brand" />
          <label>
            Store
            <DropDown
              ariaLabel="Store"
              value={store}
              onChange={changeFilter(setStore)}
              options={[
                { value: 'all', label: 'All stores' },
                { value: 'store1920', label: 'Store1920' },
                { value: 'hamody', label: 'Hamody' },
              ]}
            />
          </label>
          <label>
            Price
            <DropDown
              ariaLabel="Price"
              value={priceCompare}
              onChange={changeFilter(setPriceCompare)}
              options={[
                { value: 'all', label: 'Any price' },
                { value: 'store1920_higher', label: 'Store1920 higher' },
                { value: 'hamody_higher', label: 'Hamody higher' },
                { value: 'same', label: 'Same price' },
                { value: 'diff', label: 'Price different' },
              ]}
            />
          </label>
          <label>
            Stock
            <DropDown
              ariaLabel="Stock"
              value={stock}
              onChange={changeFilter(setStock)}
              options={[
                { value: 'all', label: 'All stock' },
                { value: 'in', label: 'In stock' },
                { value: 'low', label: 'Low stock' },
                { value: 'out', label: 'Out of stock' },
              ]}
            />
          </label>
          <label>
            Status
            <DropDown
              ariaLabel="Status"
              value={published}
              onChange={changeFilter(setPublished)}
              options={[
                { value: 'all', label: 'Any status' },
                { value: 'yes', label: 'Published' },
                { value: 'no', label: 'Unpublished' },
              ]}
            />
          </label>
        </div>

        <div className="send-bar">
          <div className="send-bar-row">
            <strong>Send products</strong>
            <label>
              From
              <DropDown
                ariaLabel="Send from store"
                value={sendFromStore}
                onChange={setSendFromStore}
                options={[
                  { value: 'store1920', label: 'Store1920' },
                  { value: 'hamody', label: 'Hamody' },
                ]}
              />
            </label>
            <span>to {STORE_NAMES[otherStoreId(sendFromStore)]}</span>
            <input
              value={sendSku}
              onChange={(event) => setSendSku(event.target.value)}
              placeholder="SKU for one product"
            />
            <button className="btn send" type="button" disabled={sendingKey === 'preview'} onClick={openSkuSend}>
              Send one product
            </button>
            <button className="btn send" type="button" onClick={() => openBulkSend('selected')}>Send selected</button>
            <button className="btn send" type="button" onClick={() => openBulkSend('missing')}>Send missing</button>
            <button className="btn send" type="button" onClick={() => openBulkSend('all')}>
              Send all from {STORE_NAMES[sendFromStore]}
            </button>
          </div>
        </div>

        <div className="catalog-actions">
          <label className="bulk-check">
            <input type="checkbox" checked={pageSelected} onChange={togglePage} />
            Select this page
          </label>
          <span>{bulkCountLabel}</span>
          <DropDown
            ariaLabel="Price change scope"
            value={bulkScope}
            onChange={(value) => { setBulkScope(value); setBulkPreview(null); }}
            options={[
              { value: 'selected', label: 'Selected products' },
              { value: 'filtered', label: 'Every product in this filter' },
            ]}
          />
          <DropDown
            ariaLabel="Price change target"
            value={bulkTarget}
            onChange={(value) => { setBulkTarget(value); setBulkPreview(null); }}
            options={[
              { value: 'row', label: 'This store listing' },
              { value: 'other', label: 'Other store only' },
              { value: 'both', label: 'Both stores' },
            ]}
          />
          <DropDown
            ariaLabel="Price change mode"
            value={bulkMode}
            onChange={(value) => { setBulkMode(value); setBulkPreview(null); }}
            options={[
              { value: 'set', label: 'Set price' },
              { value: 'increase', label: 'Raise price' },
              { value: 'decrease', label: 'Lower price' },
            ]}
          />
          {bulkMode !== 'set' ? (
            <DropDown
              ariaLabel="Price change unit"
              value={bulkUnit}
              onChange={(value) => { setBulkUnit(value); setBulkPreview(null); }}
              options={[
                { value: 'amount', label: 'By AED' },
                { value: 'percent', label: 'By percent' },
              ]}
            />
          ) : null}
          <input
            type="number"
            min="0"
            step="0.01"
            value={bulkValue}
            onChange={(event) => { setBulkValue(event.target.value); setBulkPreview(null); }}
            placeholder={bulkMode === 'set' ? 'New price' : bulkUnit === 'percent' ? 'Percent' : 'Amount'}
          />
          <button className="btn" type="button" disabled={bulkSaving} onClick={previewBulk}>
            {bulkSaving ? 'Checking…' : 'Review price change'}
          </button>
        </div>

        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="ok-note">{notice}</p> : null}
        {(data?.errors || []).map((item) => (
          <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
        ))}
        {loading ? <div className="loading slim">Updating products…</div> : null}

        <div className="catalog-table-wrap">
          {!data && loading ? <div className="loading">Loading products from both stores…</div> : null}
          {products.length ? (
            <table className="catalog-table">
              <thead>
                <tr>
                  <th></th>
                  <th>Product</th>
                  <th>Store1920</th>
                  <th>Hamody</th>
                  <th>Hamody − Store1920</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => {
                  const other = otherStoreOf(product.storeId);
                  const key = productKey(product);
                  const store1920 = listingFor(product, 'store1920');
                  const hamody = listingFor(product, 'hamody');
                  const gap = priceGap(product);
                  return (
                    <tr className={`${!product.otherStore ? 'missing' : ''} ${selected[key] ? 'picked' : ''}`} key={key}>
                      <td>
                        <label className="bulk-check">
                          <input type="checkbox" checked={Boolean(selected[key])} onChange={() => toggleProduct(product)} />
                        </label>
                      </td>
                      <td>
                        <div className="catalog-product">
                          {product.image ? <img className="product-photo" src={product.image} alt="" /> : <div className="product-photo empty" />}
                          <div>
                            <a href={product.productUrl} target="_blank" rel="noreferrer">{product.name}</a>
                            <div className="product-meta">
                              <span className={`pill ${product.storeId}`}>{product.storeName}</span>
                              <span>{product.sku || 'No SKU'}</span>
                              <span className={`status ${product.published ? 'ok' : 'warn'}`}>{product.published ? 'Published' : 'Unpublished'}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      {[
                        ['store1920', store1920],
                        ['hamody', hamody],
                      ].map(([storeId, listing]) => (
                        <td key={storeId}>
                          {listing.present ? (
                            <div className={`catalog-price ${listing.side || ''}`}>
                              <b>{money(listing.price)}</b>
                              <small className={listing.stockQuantity < 20 ? 'bad' : ''}>Stock {listing.stockQuantity}</small>
                              {listing.side ? <em className={`price-tag ${listing.side}`}>{priceLabel(listing.side)}</em> : null}
                            </div>
                          ) : (
                            <span className="catalog-missing">Not listed</span>
                          )}
                        </td>
                      ))}
                      <td>
                        {gap == null ? <span className="muted">—</span> : (
                          <b className={gap === 0 ? '' : gap > 0 ? 'gap-up' : 'gap-down'}>
                            {gap === 0 ? 'Same' : `${gap > 0 ? '+' : '−'}${money(Math.abs(gap))}`}
                          </b>
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button className="btn tiny" type="button" onClick={() => setEditListings(listingsFromProduct(product))}>
                            {product.otherStore ? 'Edit both stores' : 'Edit product'}
                          </button>
                          {!product.otherStore && product.sku ? (
                            <button className="btn tiny send" type="button" disabled={sendingKey === key} onClick={() => askToSend(product)}>
                              Send to {other.name}
                            </button>
                          ) : !product.sku ? (
                            <small>Add a SKU to send it</small>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          {data && !loading && !products.length ? <div className="loading">No products match these filters.</div> : null}
        </div>

        <div className="pager">
          <button className="btn ghost" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
          <span>Page {data?.page || 1} of {data?.totalPages || 1} · {data?.total || 0} products</span>
          <button className="btn" type="button" disabled={page >= (data?.totalPages || 1)} onClick={() => setPage((value) => value + 1)}>Next</button>
        </div>
      </div>

      {editListings ? (
        <ProductEditPanel
          listings={editListings}
          onClose={() => {
            setEditListings(null);
            setReloadKey((value) => value + 1);
          }}
          onSaved={(message) => {
            setNotice(message);
            setEditListings(null);
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {pending && pendingOther ? (
        <SendPriceModal
          title={`Send to ${pendingOther.name}`}
          items={[sendItemFromProduct(pending)]}
          rule={sendRule}
          onRuleChange={setSendRule}
          copyOptions={copyOptions}
          onCopyOptionsChange={setCopyOptions}
          fromStore={pending.storeId}
          toStore={pendingOther.id}
          lockFromStore
          showSkuField
          sending={Boolean(sendingKey)}
          onCancel={() => setPending(null)}
          onConfirm={confirmSend}
        />
      ) : null}

      {bulkSend ? (
        <SendPriceModal
          title={
            bulkSend.scope === 'all'
              ? `Send all products from ${STORE_NAMES[bulkSend.fromStore]}`
              : bulkSend.scope === 'missing'
                ? `Send ${bulkSend.count || bulkSend.items.length} missing ${(bulkSend.count || bulkSend.items.length) === 1 ? 'product' : 'products'}`
                : 'Send selected products'
          }
          items={bulkSend.items}
          count={bulkSend.count || bulkSend.items.length}
          rule={sendRule}
          onRuleChange={setSendRule}
          copyOptions={copyOptions}
          onCopyOptionsChange={setCopyOptions}
          fromStore={bulkSend.fromStore}
          toStore={bulkSend.toStore}
          lockFromStore
          alreadyOnTarget={bulkSend.alreadyOnTarget || 0}
          progressText={sendProgress}
          sending={sendingKey === 'bulk'}
          onCancel={() => setBulkSend(null)}
          onConfirm={confirmBulkSend}
        />
      ) : null}

      {bulkPreview ? (
        <div className="send-overlay" onClick={() => { if (!bulkSaving) setBulkPreview(null); }}>
          <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="bulk-title" onClick={(event) => event.stopPropagation()}>
            <p className="send-kicker">Bulk price</p>
            <h2 id="bulk-title">Change {bulkPreview.count} prices</h2>
            <p className="send-note">
              {bulkMode === 'set' ? `Set price to ${money(bulkValue)}.` : null}
              {bulkMode === 'increase' ? `Raise price by ${bulkUnit === 'percent' ? `${bulkValue}%` : money(bulkValue)}.` : null}
              {bulkMode === 'decrease' ? `Lower price by ${bulkUnit === 'percent' ? `${bulkValue}%` : money(bulkValue)}.` : null}
              {' '}
              {bulkTarget === 'both' ? 'Both stores.' : bulkTarget === 'other' ? 'Other store only.' : 'This store listing only.'}
            </p>
            <div className="bulk-samples">
              {(bulkPreview.samples || []).map((sample) => (
                <div key={`${sample.storeId}-${sample.productId}`}>
                  <span className={`pill ${sample.storeId}`}>{STORE_NAMES[sample.storeId]}</span>
                  <span>{money(sample.from)} → {money(sample.price)}</span>
                </div>
              ))}
            </div>
            <div className="send-actions">
              <button className="btn ghost" type="button" disabled={bulkSaving} onClick={() => setBulkPreview(null)}>Cancel</button>
              <button className="btn" type="button" disabled={bulkSaving} onClick={applyBulk}>
                {bulkSaving ? 'Saving…' : 'Apply price change'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Shell>
  );
}
