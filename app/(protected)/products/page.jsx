'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import StockSync, { useStockSync } from '@/components/StockSync';
import Shell from '@/components/Shell';
import ExportExcel from '@/components/ExportExcel';
import useHubSearch from '@/components/useHubSearch';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import SendPriceModal from '@/components/SendPriceModal';
import ProductEditPanel from '@/components/ProductEditPanel';
import { useCanEdit } from '@/components/Access';
import BulkActionModal from '@/components/BulkActionModal';
import BulkCategoryModal, { NO_CATEGORY, categoryOptions } from '@/components/BulkCategoryModal';
import MatchPriceModal from '@/components/MatchPriceModal';
import MergeDetailsModal from '@/components/MergeDetailsModal';
import AutofillModal from '@/components/AutofillModal';
import TranslateArabicModal from '@/components/TranslateArabicModal';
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
  return `${product.storeId}-${product.id || product.productId}`;
}

function snapshotProduct(product) {
  return {
    storeId: product.storeId,
    productId: product.id || product.productId,
    id: product.id || product.productId,
    sku: product.sku || '',
    name: product.name || '',
    price: product.price,
    otherStore: product.otherStore || null,
    duplicateSku: Boolean(product.duplicateSku),
    storeName: product.storeName,
    descriptionMismatch: Boolean(product.descriptionMismatch),
  };
}

function mergeRowFromProduct(product) {
  if (!product?.otherStore?.id) return null;
  const store1920 = product.storeId === 'store1920' ? (product.productId || product.id) : product.otherStore.id;
  const hamody = product.storeId === 'hamody' ? (product.productId || product.id) : product.otherStore.id;
  if (!store1920 || !hamody) return null;
  return {
    sku: product.sku || '',
    name: product.name || '',
    both: true,
    details: ['description'],
    store1920: { id: store1920 },
    hamody: { id: hamody },
  };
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
      published: product.published !== false,
      side: product.priceSide,
    };
  }
  if (product.otherStore) {
    return {
      present: true,
      price: product.otherStore.price,
      stockQuantity: product.otherStore.stockQuantity,
      published: product.otherStore.published !== false,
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
  const editable = useCanEdit();
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState([]);
  const [editCategories, setEditCategories] = useState(false);
  const [stock, setStock] = useState('all');
  const [published, setPublished] = useState('all');
  const [priceCompare, setPriceCompare] = useState('all');
  const [descriptionCompare, setDescriptionCompare] = useState('all');
  const [mergeRows, setMergeRows] = useState(null);
  const [belowKind, setBelowKind] = useState('stock');
  const [belowAmount, setBelowAmount] = useState('');
  const [belowSearch, setBelowSearch] = useState('');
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
  const [bulkTarget, setBulkTarget] = useState('both');
  const [bulkMode, setBulkMode] = useState('set');
  const [bulkUnit, setBulkUnit] = useState('amount');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkPreview, setBulkPreview] = useState(null);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editListings, setEditListings] = useState(null);
  const [addingProduct, setAddingProduct] = useState(false);
  const [bulkAction, setBulkAction] = useState(null);
  const [matchPrice, setMatchPrice] = useState(null);
  const [autofill, setAutofill] = useState(null);
  const [arabicTranslate, setArabicTranslate] = useState(null);
  const [selectingAll, setSelectingAll] = useState(false);
  const [toolPanel, setToolPanel] = useState('');

  const ready = useHubSearch(setQ, setSearch);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setBelowSearch(belowAmount);
      setPage(1);
      setSelected({});
      setBulkPreview(null);
    }, 250);
    return () => clearTimeout(timer);
  }, [belowAmount]);

  function listParams(extra = {}) {
    return new URLSearchParams({
      store,
      q: search,
      category,
      stock,
      published,
      priceCompare,
      descriptionCompare,
      belowKind,
      belowAmount: belowSearch,
      ...extra,
    });
  }

  function currentFilters() {
    return {
      store,
      q: search,
      category,
      stock,
      published,
      priceCompare,
      descriptionCompare,
      belowKind,
      belowAmount: belowSearch,
    };
  }

  useEffect(() => {
    if (!ready) return;
    fetch('/api/product/bulk-category')
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => { if (payload?.categories) setCategories(payload.categories); })
      .catch(() => {});
  }, [ready]);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    setLoading(true);
    const params = listParams({
      page: String(page),
      limit: '20',
    });
    loadWithProgress(`/api/products?${params}`, controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted && payload) {
          setData(payload);
          setError((current) => (current === 'Could not load products' ? '' : current));
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        failProgress();
        setError('Could not load products');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [ready, store, search, category, stock, published, priceCompare, descriptionCompare, belowKind, belowSearch, page, reloadKey, loadWithProgress, failProgress]);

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

  const liveQuery = listParams({ page: String(page), limit: '20', live: '1' }).toString();
  const liveRef = useRef(liveQuery);
  liveRef.current = liveQuery;
  const stockSync = useStockSync(async () => {
    const query = liveRef.current;
    try {
      const response = await fetch(`/api/products?${query}`, { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json();
      if (liveRef.current !== query || !Array.isArray(payload.products)) return;
      setData(payload);
    } catch {
      // The next stock change refreshes again.
    }
  }, loading || Boolean(editListings || addingProduct || bulkAction || editCategories || matchPrice || mergeRows || autofill || arabicTranslate || pending || bulkSend || bulkSaving));

  const products = data?.products || [];
  const selectedProducts = useMemo(
    () => Object.values(selected).filter(Boolean),
    [selected],
  );
  const pageSelected = products.length > 0 && products.every((product) => selected[productKey(product)]);

  function changeFilter(setter) {
    return (value) => {
      setter(value);
      setPage(1);
      setSelected({});
      setBulkPreview(null);
      setNotice('');
    };
  }

  function toggleProduct(product) {
    const key = productKey(product);
    setSelected((current) => {
      const next = { ...current };
      if (next[key]) delete next[key];
      else next[key] = snapshotProduct(product);
      return next;
    });
    setBulkPreview(null);
  }

  function togglePage() {
    setSelected((current) => {
      const next = { ...current };
      if (pageSelected) {
        products.forEach((product) => { delete next[productKey(product)]; });
      } else {
        products.forEach((product) => { next[productKey(product)] = snapshotProduct(product); });
      }
      return next;
    });
    setBulkPreview(null);
  }

  async function selectAllFiltered() {
    setSelectingAll(true);
    setError('');
    try {
      const response = await fetch(`/api/products?${listParams({ keys: '1' })}`);
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not select products in this filter');
      const next = {};
      (payload.items || []).forEach((item) => {
        next[productKey(item)] = snapshotProduct(item);
      });
      setSelected(next);
      setBulkPreview(null);
      setNotice(`Selected ${payload.total || payload.items?.length || 0} products in this filter.`);
    } catch (err) {
      setError(err.message || 'Could not select products in this filter');
    } finally {
      setSelectingAll(false);
    }
  }

  function openBulkAction(action) {
    setError('');
    setNotice('');
    if (bulkScope === 'selected' && !selectedProducts.length) {
      setError(`Select products, or switch bulk change to every product in this filter.`);
      return;
    }
    const count = bulkScope === 'filtered' ? (data?.total || 0) : selectedProducts.length;
    if (!count) {
      setError('No products match this action.');
      return;
    }
    setBulkAction({ action, count });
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
        .filter((product) => product.sku && product.storeId === fromStore && !product.otherStore && !product.duplicateSku)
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
        : currentFilters();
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
      items: selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.productId || product.id })),
      filters: currentFilters(),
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

  const filtersOn = store !== 'all' || Boolean(category) || priceCompare !== 'all' || descriptionCompare !== 'all' || stock !== 'all' || published !== 'all' || Boolean(q) || belowAmount !== '';
  const pendingOther = pending ? otherStoreOf(pending.storeId) : null;
  const bulkCountLabel = bulkScope === 'filtered'
    ? `${data?.total || 0} products in this filter`
    : `${selectedProducts.length} selected`;
  const bulkScopeLabel = bulkScope === 'filtered'
    ? `${data?.total || 0} products in this filter`
    : `${selectedProducts.length} selected products`;

  function higherStoreOf(product) {
    const store1920Price = Number(listingFor(product, 'store1920').price);
    const hamodyPrice = Number(listingFor(product, 'hamody').price);
    if (Number.isFinite(hamodyPrice) && Number.isFinite(store1920Price) && hamodyPrice > store1920Price) return 'hamody';
    return 'store1920';
  }

  function openMigrateDescription(list) {
    const rows = list.map(mergeRowFromProduct).filter(Boolean);
    if (!rows.length) {
      setError('Select products whose descriptions are different on the two stores.');
      return;
    }
    setError('');
    setNotice('');
    const one = rows.length === 1 ? rows[0] : null;
    setMergeRows({
      rows,
      title: one ? `Migrate description for ${one.name || one.sku}` : `Migrate descriptions for ${rows.length} products`,
    });
  }

  function openMatchPrice(product) {
    const listings = listingsFromProduct(product).map((item) => ({ storeId: item.storeId, productId: item.productId }));
    if (listings.length < 2) {
      setError('This product is only on one store.');
      return;
    }
    setError('');
    setNotice('');
    setMatchPrice({
      title: `Make ${product.name} the same price`,
      scope: 'selected',
      items: listings.slice(0, 1),
      countLabel: `${product.sku || 'No SKU'} · Choose which store price to keep.`,
      defaultSource: higherStoreOf(product),
    });
  }

  function openBulkAutofill() {
    if (!selectedProducts.length) {
      setError('Select products to auto-fill first.');
      return;
    }
    const seen = new Set();
    const items = [];
    for (const product of selectedProducts) {
      const key = String(product.sku || `${product.storeId}:${product.id}`).trim();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        storeId: product.storeId,
        productId: product.productId || product.id,
        name: product.name,
        sku: product.sku,
        listings: listingsFromProduct(product),
      });
    }
    if (items.length > 10) {
      setError('AI Auto Fill can run for up to 10 products at a time.');
      return;
    }
    setError('');
    setNotice('');
    setAutofill({
      items,
      countLabel: `${items.length} selected product${items.length === 1 ? '' : 's'}. Each one needs an image.`,
    });
  }

  function openBulkTranslate() {
    if (!selectedProducts.length) {
      setError('Select products to translate to Arabic first.');
      return;
    }
    const seen = new Set();
    const items = [];
    for (const product of selectedProducts) {
      const key = String(product.sku || `${product.storeId}:${product.id}`).trim();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        storeId: product.storeId,
        productId: product.productId || product.id,
        name: product.name,
        sku: product.sku,
        listings: listingsFromProduct(product),
      });
    }
    if (items.length > 15) {
      setError('Arabic translation can run for up to 15 products at a time.');
      return;
    }
    setError('');
    setNotice('');
    setArabicTranslate({
      items,
      countLabel: `${items.length} selected product${items.length === 1 ? '' : 's'}.`,
    });
  }

  function openBulkMatchPrice() {
    if (bulkScope === 'selected' && !selectedProducts.length) {
      setError('Select products, or switch bulk change to every product in this filter.');
      return;
    }
    setError('');
    setNotice('');
    setMatchPrice({
      title: bulkScope === 'filtered' ? 'Make filter prices the same' : 'Make selected prices the same',
      scope: bulkScope,
      items: selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.productId || product.id })),
      countLabel: bulkScope === 'filtered'
        ? `${data?.total || 0} products in this filter. Choose which store price to keep.`
        : `${selectedProducts.length} selected products. Choose which store price to keep.`,
      defaultSource: 'store1920',
    });
  }

  return (
    <Shell
      title="Products"
      subtitle="Store1920 and Hamody side by side. Filter the gap, then change prices or send a missing listing."
      actions={(
        <>
          <StockSync status={stockSync} />
          <ExportExcel kind="products" filters={currentFilters()} count={data?.total} disabled={loading || !data?.total} onError={setError} />
          {editable ? <>
          <button className={`btn ghost ${toolPanel === 'send' ? 'is-on' : ''}`} type="button" aria-expanded={toolPanel === 'send'} onClick={() => setToolPanel((value) => (value === 'send' ? '' : 'send'))}>
            Send products
          </button>
          <button className="btn add" type="button" onClick={() => { setError(''); setNotice(''); setAddingProduct(true); }}>
            + Add product
          </button>
          </> : null}
        </>
      )}
    >
      <div className="products-board catalog-board">
        <div className="catalog-toolbar">
          <label>
            Search
            <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search name, SKU, variant SKU, brand" />
          </label>
          <label>
            Store
            <DropDown
              ariaLabel="Store"
              value={store}
              onChange={(value) => {
                changeFilter(setStore)(value);
                setBulkTarget(value === 'all' ? 'both' : value);
              }}
              options={[
                { value: 'all', label: 'All stores' },
                { value: 'store1920', label: 'Store1920' },
                { value: 'hamody', label: 'Hamody' },
              ]}
            />
          </label>
          <label>
            Category
            <DropDown
              ariaLabel="Category"
              menuWidth={280}
              searchable
              value={category}
              onChange={changeFilter(setCategory)}
              options={[{ value: '', label: 'All categories' }, NO_CATEGORY, ...categoryOptions(categories)]}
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
            Description
            <DropDown
              ariaLabel="Description"
              value={descriptionCompare}
              onChange={changeFilter(setDescriptionCompare)}
              options={[
                { value: 'all', label: 'Any description' },
                { value: 'same', label: 'Same description' },
                { value: 'diff', label: 'Description different' },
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
          <label>
            Less than
            <span className="less-than-fields">
              <DropDown
                ariaLabel="Less than"
                value={belowKind}
                onChange={changeFilter(setBelowKind)}
                options={[
                  { value: 'stock', label: 'Stock' },
                  { value: 'price', label: 'Price' },
                ]}
              />
              <input
                type="number"
                min="0"
                step={belowKind === 'price' ? '0.01' : '1'}
                value={belowAmount}
                onChange={(event) => setBelowAmount(event.target.value)}
                placeholder="Amount"
              />
            </span>
          </label>
          {filtersOn ? (
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                setQ('');
                setSearch('');
                setStore('all');
                setBulkTarget('both');
                setPriceCompare('all');
                setCategory('');
                setStock('all');
                setPublished('all');
                setBelowKind('stock');
                setBelowAmount('');
                setBelowSearch('');
                setPage(1);
                setSelected({});
                setBulkPreview(null);
              }}
            >
              Clear filters
            </button>
          ) : null}
        </div>

        {toolPanel === 'send' ? (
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
            <button className="btn ghost" type="button" onClick={() => setToolPanel('')}>Close</button>
          </div>
        </div>
        ) : null}

        {editable ? <div className={`catalog-actions ${selectedProducts.length || bulkScope === 'filtered' ? 'has-selection' : ''}`}>
          <label className="bulk-check">
            <input type="checkbox" checked={pageSelected} onChange={togglePage} />
            Select this page
          </label>
          <button className="btn ghost" type="button" disabled={selectingAll || !data?.total} onClick={selectAllFiltered}>
            {selectingAll ? 'Selecting…' : 'Select all in this filter'}
          </button>
          {selectedProducts.length ? (
            <button className="btn ghost" type="button" onClick={() => { setSelected({}); setBulkPreview(null); }}>
              Clear selection
            </button>
          ) : null}
          {selectedProducts.length ? (
            <ExportExcel kind="products" selected={selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.productId || product.id }))} onError={setError} />
          ) : null}
          <span className="bulk-count">{bulkCountLabel}</span>
          <span className="bulk-sep" />
          <DropDown
            ariaLabel="Bulk action scope"
            value={bulkScope}
            onChange={(value) => { setBulkScope(value); setBulkPreview(null); }}
            options={[
              { value: 'selected', label: 'Selected products' },
              { value: 'filtered', label: 'Every product in this filter' },
            ]}
          />
          <button className="btn ghost" type="button" onClick={() => openBulkAction('draft')}>Draft</button>
          <button className="btn ghost" type="button" onClick={() => { setError(''); setNotice(''); setEditCategories(true); }}>Edit categories</button>
          <button className="btn ghost" type="button" onClick={openBulkMatchPrice}>Make same price</button>
          <button className="btn ghost" type="button" onClick={() => openMigrateDescription(selectedProducts.filter((product) => product.descriptionMismatch))}>
            Migrate description
          </button>
          <button className="btn ghost" type="button" onClick={openBulkAutofill}>AI Auto Fill</button>
          <button className="btn ghost" type="button" onClick={openBulkTranslate}>Translate to Arabic</button>
          <button className={`btn ghost ${toolPanel === 'price' ? 'is-on' : ''}`} type="button" aria-expanded={toolPanel === 'price'} onClick={() => setToolPanel((value) => (value === 'price' ? '' : 'price'))}>
            Change prices
          </button>
          {toolPanel === 'price' ? (
          <div className="bulk-price-row">
          <strong>Change prices</strong>
          <DropDown
            ariaLabel="Price change target"
            value={bulkTarget}
            onChange={(value) => { setBulkTarget(value); setBulkPreview(null); }}
            options={[
              { value: 'both', label: 'Both stores' },
              { value: 'store1920', label: 'Store1920 only' },
              { value: 'hamody', label: 'Hamody only' },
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
          ) : null}
        </div> : null}

        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="ok-note">{notice}</p> : null}
        {(data?.errors || []).map((item) => (
          <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
        ))}
        <LoadProgress progress={progress} />

        <div className="catalog-table-wrap" hidden={!data && loading}>
          {products.length ? (
            <table className="catalog-table">
              <thead>
                <tr>
                  {editable ? <th></th> : null}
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
                      {editable ? (
                        <td>
                          <label className="bulk-check">
                            <input type="checkbox" checked={Boolean(selected[key])} onChange={() => toggleProduct(product)} />
                          </label>
                        </td>
                      ) : null}
                      <td>
                        <div className="catalog-product">
                          {product.image ? <img className="product-photo" src={product.image} alt="" /> : <div className="product-photo empty" />}
                          <div>
                            <a href={product.productUrl} target="_blank" rel="noreferrer">{product.name}</a>
                            <div className="product-meta">
                              <span>{product.sku || 'No SKU'}</span>
                              {product.categoryNames ? (
                                <span className="product-category" title={product.categoryNames.join(', ')}>
                                  {product.categoryNames.slice(0, 2).join(', ') || 'No category'}
                                  {product.categoryNames.length > 2 ? ` +${product.categoryNames.length - 2}` : ''}
                                </span>
                              ) : null}
                              {product.otherStore ? null : <span className={`pill ${product.storeId}`}>{product.storeName}{product.duplicateSku ? '' : ' only'}</span>}
                              {product.duplicateSku ? <span className="status warn">Duplicate SKU</span> : null}
                            </div>
                            {product.variants?.length ? (
                              <ul className="variant-hits">
                                {product.variants.slice(0, 6).map((variant, index) => (
                                  <li key={`${variant.sku}-${index}`}>
                                    <b>{variant.sku}</b>{variant.label && variant.label !== variant.sku ? ` · ${variant.label}` : ''}
                                    <span>{money(variant.price)}, stock {variant.stock}</span>
                                  </li>
                                ))}
                                {product.variants.length > 6 ? <li>+{product.variants.length - 6} more variants</li> : null}
                              </ul>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      {[
                        ['store1920', store1920],
                        ['hamody', hamody],
                      ].map(([storeId, listing]) => (
                        <td key={storeId} className={`store-col ${storeId}`}>
                          {listing.present ? (
                            <div className={`catalog-price ${listing.side || ''}`}>
                              <b>{money(listing.price)}</b>
                              <small className={listing.stockQuantity < 20 ? 'bad' : ''}>Stock {listing.stockQuantity}</small>
                              {listing.side ? <em className={`price-tag ${listing.side}`}>{priceLabel(listing.side)}</em> : null}
                              <span className={`status ${listing.published ? 'ok' : 'warn'}`}>{listing.published ? 'Published' : 'Unpublished'}</span>
                            </div>
                          ) : (
                            <span className="catalog-missing">{product.duplicateSku ? 'Paired with another listing' : 'Not listed'}</span>
                          )}
                        </td>
                      ))}
                      <td>
                        {gap == null ? <span className="muted">—</span> : (
                          <div className="catalog-gap">
                            <b className={gap === 0 ? '' : gap > 0 ? 'gap-up' : 'gap-down'}>
                              {gap === 0 ? 'Same' : `${gap > 0 ? '+' : '−'}${money(Math.abs(gap))}`}
                            </b>
                            {product.descriptionMismatch ? <span className="status warn">Description different</span> : null}
                          </div>
                        )}
                      </td>
                      <td>
                        {!editable ? (
                          <div className="row-actions">
                            <button className="btn tiny ghost" type="button" onClick={() => setEditListings(listingsFromProduct(product))}>View product</button>
                          </div>
                        ) : <div className="row-actions">
                          <button className="btn tiny" type="button" onClick={() => setEditListings(listingsFromProduct(product))}>
                            {product.otherStore ? 'Edit both stores' : 'Edit product'}
                          </button>
                          <button className="btn tiny ghost" type="button" onClick={() => setEditListings(listingsFromProduct(product))}>
                            AI Auto Fill
                          </button>
                          {product.otherStore && gap != null && gap !== 0 ? (
                            <button className="btn tiny ghost" type="button" onClick={() => openMatchPrice(product)}>
                              Make same price
                            </button>
                          ) : null}
                          {product.otherStore && product.descriptionMismatch ? (
                            <button className="btn tiny ghost" type="button" onClick={() => openMigrateDescription([product])}>
                              Migrate description
                            </button>
                          ) : null}
                          {product.duplicateSku ? null : !product.otherStore && product.sku ? (
                            <button className="btn tiny send" type="button" disabled={sendingKey === key} onClick={() => askToSend(product)}>
                              Send to {other.name}
                            </button>
                          ) : !product.sku && !product.otherStore ? (
                            <small>Add a SKU to send it</small>
                          ) : null}
                        </div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          {data && !loading && !products.length ? <div className="loading">No products match these filters.</div> : null}
        </div>

        <div className="pager" hidden={!data}>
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

      {addingProduct ? (
        <ProductEditPanel
          create
          onClose={() => setAddingProduct(false)}
          onSaved={(message) => {
            setNotice(message);
            setAddingProduct(false);
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {autofill ? (
        <AutofillModal
          items={autofill.items}
          countLabel={autofill.countLabel}
          onClose={() => setAutofill(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} products could not be auto-filled.`);
            setAutofill(null);
            setSelected({});
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {arabicTranslate ? (
        <TranslateArabicModal
          items={arabicTranslate.items}
          countLabel={arabicTranslate.countLabel}
          onClose={() => setArabicTranslate(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} listings could not be translated.`);
            setArabicTranslate(null);
            setSelected({});
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {mergeRows ? (
        <MergeDetailsModal
          rows={mergeRows.rows}
          editable={editable}
          focusGroup="description"
          kicker="Migrate description"
          title={mergeRows.title}
          onClose={() => setMergeRows(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) {
              const first = payload.errors[0];
              setError(`Some descriptions could not be migrated (${payload.errors.length}): ${first.sku ? `${first.sku}: ` : ''}${first.error}`);
            }
            setMergeRows(null);
            setSelected({});
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {matchPrice ? (
        <MatchPriceModal
          title={matchPrice.title}
          items={matchPrice.items}
          scope={matchPrice.scope}
          filters={currentFilters()}
          countLabel={matchPrice.countLabel}
          defaultSource={matchPrice.defaultSource}
          onClose={() => setMatchPrice(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} prices could not be matched.`);
            setMatchPrice(null);
            setSelected({});
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {editCategories ? (
        <BulkCategoryModal
          categories={categories}
          scope={bulkScope}
          items={selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.productId || product.id }))}
          filters={currentFilters()}
          filteredCount={data?.total || 0}
          onClose={() => setEditCategories(false)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.warnings?.length) setError(payload.warnings.join(' '));
            setEditCategories(false);
            setSelected({});
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {bulkAction ? (
        <BulkActionModal
          action={bulkAction.action}
          count={bulkAction.count}
          scopeLabel={bulkScopeLabel}
          scope={bulkScope}
          items={selectedProducts.map((product) => ({ storeId: product.storeId, productId: product.productId || product.id }))}
          filters={currentFilters()}
          onClose={() => setBulkAction(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} products could not be updated.`);
            setBulkAction(null);
            setSelected({});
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
              {bulkTarget === 'both' ? 'Both stores.' : `${STORE_NAMES[bulkTarget]} only.`}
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
