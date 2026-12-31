'use client';

import { useEffect, useRef, useState } from 'react';
import StockSync, { useStockSync } from '@/components/StockSync';
import Shell from '@/components/Shell';
import ExportExcel from '@/components/ExportExcel';
import FilterChips from '@/components/FilterChips';
import SendPriceModal from '@/components/SendPriceModal';
import ProductEditPanel from '@/components/ProductEditPanel';
import { useCanEdit } from '@/components/Access';
import MatchPriceModal from '@/components/MatchPriceModal';
import TranslateArabicModal from '@/components/TranslateArabicModal';
import MergeDetailsModal from '@/components/MergeDetailsModal';
import { detailLabel } from '@/lib/detailGroups';
import DropDown from '@/components/DropDown';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import { money } from '@/lib/format';
import { DEFAULT_COPY_OPTIONS, otherStoreId } from '@/lib/copyOptions';
import { previewSend, sendInBatches } from '@/lib/sendClient';

const EMPTY_RULE = { mode: 'keep', unit: 'percent', value: '' };
const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

const FILTERS = [
  ['all', 'All SKUs'],
  ['both', 'On both stores'],
  ['missing', 'Missing on one store'],
  ['same', 'Same price'],
  ['price', 'Price mismatch'],
  ['stock', 'Stock mismatch'],
  ['details', 'Details mismatch'],
  ['store1920', 'Only Store1920'],
  ['hamody', 'Only Hamody'],
];

const STAT_CARDS = [
  { match: 'both', key: 'both', label: 'Same SKU on both', tone: 'teal' },
  { match: 'price', key: 'priceMismatch', label: 'Price different', tone: 'violet' },
  { match: 'details', key: 'detailsMismatch', label: 'Details different', tone: 'pink' },
  { match: 'store1920', key: 'onlyStore1920', label: 'Only Store1920', tone: 'orange' },
  { match: 'hamody', key: 'onlyHamody', label: 'Only Hamody', tone: 'blue' },
  { match: 'missing', key: 'missing', label: 'Missing on one store', tone: 'pink' },
];

function snapshot(row) {
  const side = (value) => (value ? { id: value.id, price: value.price, brand: value.brand } : null);
  return {
    sku: row.sku,
    name: row.name,
    both: row.both,
    onlyStore1920: row.onlyStore1920,
    onlyHamody: row.onlyHamody,
    priceMismatch: row.priceMismatch,
    variantOnly: Boolean(row.variantOnly),
    details: row.details || [],
    store1920: side(row.store1920),
    hamody: side(row.hamody),
  };
}

function sendItemFromRow(row) {
  const fromStore = row.onlyStore1920 ? 'store1920' : 'hamody';
  const toStore = row.onlyStore1920 ? 'hamody' : 'store1920';
  const side = row[fromStore];
  return {
    sku: row.sku,
    name: row.name,
    price: side?.price || 0,
    fromStore,
    toStore,
    brand: side?.brand || '',
  };
}

export default function ComparePage() {
  const editable = useCanEdit();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [match, setMatch] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const forceRefresh = useRef(false);
  const setForceRefresh = (value) => { forceRefresh.current = value; };
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [editListings, setEditListings] = useState(null);
  const [addingProduct, setAddingProduct] = useState(false);
  const [matchPrice, setMatchPrice] = useState(null);
  const [mergeRows, setMergeRows] = useState(null);
  const [arabicTranslate, setArabicTranslate] = useState(null);
  const [mergeFocus, setMergeFocus] = useState('');
  const [selectingAll, setSelectingAll] = useState(false);
  const [copyingSku, setCopyingSku] = useState('');
  const [pending, setPending] = useState(null);
  const [bulkSend, setBulkSend] = useState(null);
  const [sendRule, setSendRule] = useState(EMPTY_RULE);
  const [copyOptions, setCopyOptions] = useState(DEFAULT_COPY_OPTIONS);
  const [sendFromStore, setSendFromStore] = useState('store1920');
  const [sendProgress, setSendProgress] = useState('');
  const [selected, setSelected] = useState({});

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      q: search,
      match,
      page: String(page),
      limit: '20',
    });
    if (forceRefresh.current) params.set('refresh', '1');
    loadWithProgress(`/api/compare?${params}`, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted || !payload) return;
        forceRefresh.current = false;
        setData(payload);
        setError((current) => (current === 'Could not load the compare list' ? '' : current));
        if (payload.detailsReady) return;
        const detailsParams = new URLSearchParams(params);
        detailsParams.set('details', '1');
        return fetch(`/api/compare?${detailsParams}`, { signal: controller.signal, cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : null))
          .then((detailsPayload) => {
            if (controller.signal.aborted || !detailsPayload) return;
            setData(detailsPayload);
            setSelected((current) => {
              const next = { ...current };
              for (const row of detailsPayload.rows || []) {
                if (next[row.sku]) next[row.sku] = snapshot(row);
              }
              return next;
            });
          });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        failProgress();
        setError('Could not load the compare list');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search, match, page, reloadKey, loadWithProgress, failProgress]);

  const liveQuery = new URLSearchParams({ q: search, match, page: String(page), limit: '20', live: '1' }).toString();
  const liveRef = useRef(liveQuery);
  liveRef.current = liveQuery;
  const stockSync = useStockSync(async () => {
    const query = liveRef.current;
    try {
      const response = await fetch(`/api/compare?${query}`, { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json();
      if (liveRef.current !== query) return;
      setData((current) => {
        if (payload.detailsReady || !current?.detailsReady) return payload;
        const previous = new Map((current.rows || []).map((row) => [row.sku, row.details || []]));
        return {
          ...payload,
          detailsReady: true,
          stats: { ...payload.stats, detailsMismatch: current.stats?.detailsMismatch ?? payload.stats?.detailsMismatch },
          counts: { ...payload.counts, details: current.counts?.details ?? payload.counts?.details },
          detailDiffs: current.detailDiffs || payload.detailDiffs,
          rows: (payload.rows || []).map((row) => ({ ...row, details: previous.get(row.sku) || row.details || [] })),
        };
      });
    } catch {
      // The next stock change refreshes again.
    }
  }, loading || Boolean(editListings || addingProduct || matchPrice || mergeRows || arabicTranslate || pending || bulkSend));

  const stats = data?.stats;
  const rows = data?.rows || [];
  const priceDiffs = data?.priceDiffs || [];
  const detailDiffs = data?.detailDiffs || [];
  const counts = data?.counts;
  const priceGapValue = match.startsWith('price:') ? match : 'price';
  const detailsView = match === 'details' || match.startsWith('details:');
  const focusGroup = match.startsWith('details:') ? match.slice(8) : '';
  const currentPage = data?.page || page;
  const selectedRows = Object.values(selected);
  const pageSelected = rows.length > 0 && rows.every((row) => selected[row.sku]);
  const selectedDetails = selectedRows.filter((row) => row.both && row.details?.length);
  const selectedPrices = selectedRows.filter((row) => row.both && row.priceMismatch && !row.variantOnly);

  function reload() {
    setForceRefresh(true);
    setReloadKey((value) => value + 1);
  }

  function openBulkTranslate() {
    if (!selectedRows.length) {
      setError('Select products to translate to Arabic first.');
      return;
    }
    const items = [];
    for (const row of selectedRows) {
      const listings = [];
      if (row.store1920?.id) listings.push({ storeId: 'store1920', productId: row.store1920.id });
      if (row.hamody?.id) listings.push({ storeId: 'hamody', productId: row.hamody.id });
      if (!listings.length) continue;
      items.push({
        storeId: listings[0].storeId,
        productId: listings[0].productId,
        name: row.name || row.sku,
        sku: row.sku,
        listings,
      });
    }
    if (!items.length) {
      setError('Those products could not be matched to a store listing.');
      return;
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

  function openEditor(row) {
    const listings = [];
    if (row.store1920?.id) listings.push({ storeId: 'store1920', productId: row.store1920.id });
    if (row.hamody?.id) listings.push({ storeId: 'hamody', productId: row.hamody.id });
    if (!listings.length) return;
    setError('');
    setNotice('');
    setEditListings(listings);
  }

  function copyRow(row) {
    const item = sendItemFromRow(row);
    setError('');
    setNotice('');
    setSendRule(EMPTY_RULE);
    setCopyOptions({ ...DEFAULT_COPY_OPTIONS, targetSku: item.sku });
    setSendProgress('');
    setSendFromStore(item.fromStore);
    setPending(row);
  }

  async function confirmSend() {
    if (!pending) return;
    const item = sendItemFromRow(pending);
    setCopyingSku(pending.sku);
    setError('');
    setNotice('');
    try {
      const payload = await sendInBatches({
        body: {
          scope: 'one',
          sku: item.sku,
          fromStore: item.fromStore,
          toStore: item.toStore,
          priceRule: sendRule,
          copyOptions,
        },
      });
      const result = payload.result || {};
      const toName = STORE_NAMES[item.toStore];
      setPending(null);
      setSelected({});
      setNotice(
        result.published
          ? `Sent ${copyOptions.targetSku || item.sku} to ${toName} at ${money(result.price)}.`
          : `Sent ${copyOptions.targetSku || item.sku} to ${toName} as unpublished. Review category or images there.`,
      );
      setForceRefresh(true);
      setReloadKey((value) => value + 1);
    } catch (err) {
      setError(err.message || 'Could not copy product');
    } finally {
      setCopyingSku('');
    }
  }

  function toggleRow(row) {
    setSelected((current) => {
      const next = { ...current };
      if (next[row.sku]) delete next[row.sku];
      else next[row.sku] = snapshot(row);
      return next;
    });
  }

  function togglePage() {
    setSelected((current) => {
      const next = { ...current };
      for (const row of rows) {
        if (pageSelected) delete next[row.sku];
        else next[row.sku] = snapshot(row);
      }
      return next;
    });
  }

  async function selectAllFiltered() {
    setSelectingAll(true);
    setError('');
    try {
      const params = new URLSearchParams({ q: search, match, keys: '1', details: '1' });
      const response = await fetch(`/api/compare?${params}`);
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not select products in this filter');
      const next = {};
      for (const row of payload.items || []) next[row.sku] = row;
      setSelected(next);
    } catch (err) {
      setError(err.message || 'Could not select products in this filter');
    } finally {
      setSelectingAll(false);
    }
  }

  function openMerge(list, group = '') {
    if (!list.length) {
      setError(group === 'description'
        ? 'Select products whose descriptions are different on the two stores.'
        : 'Select products whose details are different on the two stores.');
      return;
    }
    setError('');
    setNotice('');
    setMergeFocus(group);
    setMergeRows(list);
  }

  function openMatchPrice(list) {
    if (!list.length) {
      setError('Select products with a different price on the two stores.');
      return;
    }
    setError('');
    setNotice('');
    const one = list.length === 1 ? list[0] : null;
    setMatchPrice({
      title: one ? `Make ${one.name || one.sku} the same price` : 'Make selected prices the same',
      items: list.map((row) => ({ storeId: 'store1920', productId: row.store1920.id })),
      countLabel: one ? `${one.sku || 'No SKU'} · Choose which store price to keep.` : `${list.length} selected products. Choose which store price to keep.`,
      defaultSource: one && Number(one.hamody?.price) > Number(one.store1920?.price) ? 'hamody' : 'store1920',
    });
  }

  function openBulkSend() {
    const items = selectedRows.filter((row) => (row.onlyStore1920 || row.onlyHamody) && !row.variantOnly).map(sendItemFromRow);
    if (!items.length) {
      setError('Select products that exist on only one store.');
      return;
    }
    setError('');
    setNotice('');
    setSendRule(EMPTY_RULE);
    setCopyOptions({ ...DEFAULT_COPY_OPTIONS, targetSku: '' });
    setSendProgress('');
    setBulkSend({
      scope: 'selected',
      items,
      count: items.length,
      fromStore: items[0].fromStore,
      toStore: items[0].toStore,
    });
  }

  async function openStoreSend(scope) {
    setError('');
    setNotice('');
    setCopyingSku('preview');
    const fromStore = sendFromStore;
    const toStore = otherStoreId(fromStore);
    try {
      const payload = await previewSend({
        scope,
        fromStore,
        toStore,
        filters: { q: search, stock: 'all', published: 'all' },
      });
      if (!payload.count) {
        setError(scope === 'all'
          ? `No ${STORE_NAMES[fromStore]} products left to send.`
          : 'No missing products in this filter.');
        return;
      }
      setSendRule(EMPTY_RULE);
      setCopyOptions({ ...DEFAULT_COPY_OPTIONS, targetSku: '' });
      setSendProgress('');
      setBulkSend({
        scope,
        items: payload.items || [],
        count: payload.count,
        alreadyOnTarget: payload.alreadyOnTarget || 0,
        fromStore,
        toStore,
        filters: { q: search, stock: 'all', published: 'all' },
      });
    } catch (err) {
      setError(err.message || 'Could not load products to send');
    } finally {
      setCopyingSku('');
    }
  }

  async function confirmBulkSend() {
    if (!bulkSend) return;
    setCopyingSku('bulk');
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
      setForceRefresh(true);
      setReloadKey((value) => value + 1);
    } catch (err) {
      setError(err.message || 'Could not send products');
    } finally {
      setCopyingSku('');
      setSendProgress('');
    }
  }

  return (
    <Shell title="Compare products" subtitle="Match by SKU, edit price and details, and send a missing product to the other store in one click." actions={<>
        <StockSync status={stockSync} />
        <ExportExcel kind="compare" filters={{ q: search, match }} count={data?.total} disabled={loading || !data?.total} onError={setError} />
      </>}>
      <LoadProgress progress={progress} />
      <div className="stats stats-6">
        {STAT_CARDS.map((card) => {
          const active = match.split(':')[0] === card.match;
          return (
            <button
              key={card.match}
              type="button"
              className={`stat stat-filter ${card.tone}${active ? ' active' : ''}`}
              aria-pressed={active}
              onClick={() => { setMatch(active ? 'all' : card.match); setQ(''); setSearch(''); setPage(1); }}
            >
              <span>{card.label}</span>
              <b>{stats?.[card.key] ?? '—'}</b>
            </button>
          );
        })}
      </div>
      <div className="toolbar filters">
        <FilterChips
          value={match.split(':')[0]}
          onChange={(value) => { setMatch(value); setPage(1); }}
          options={FILTERS.map(([value, label]) => ({
            value,
            label: counts && (value !== 'details' || data.detailsReady) ? `${label} · ${counts[value] ?? 0}` : label,
          }))}
        />
        {detailsView && (detailDiffs.length || focusGroup) ? (
          <FilterChips
            value={match}
            onChange={(value) => { setMatch(value); setPage(1); }}
            options={[
              { value: 'details', label: `Any detail · ${counts?.details ?? 0}` },
              ...detailDiffs.map((item) => ({ value: `details:${item.key}`, label: `${item.label} · ${item.count}` })),
              ...(focusGroup && !detailDiffs.some((item) => item.key === focusGroup)
                ? [{ value: match, label: `${detailLabel(focusGroup)} · 0` }]
                : []),
            ]}
          />
        ) : null}
        {priceDiffs.length && !detailsView && match !== 'same' ? (
          <FilterChips
            value={match.startsWith('price') ? priceGapValue : ''}
            onChange={(value) => { setMatch(value); setPage(1); }}
            options={[
              { value: 'price', label: 'Any price gap' },
              ...priceDiffs.map((item) => ({
                value: `price:${item.amount}`,
                label: `AED ${item.amount} · ${item.count}`,
              })),
            ]}
          />
        ) : null}
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search SKU, variant SKU or product name" />
        {editable ? <div className="send-bar-row">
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
          <button className="btn send" type="button" disabled={copyingSku === 'preview'} onClick={() => openStoreSend('missing')}>
            {copyingSku === 'preview' ? 'Checking…' : 'Send missing from this store'}
          </button>
          <button className="btn send" type="button" disabled={copyingSku === 'preview'} onClick={() => openStoreSend('all')}>
            Send all from {STORE_NAMES[sendFromStore]}
          </button>
          <button className="btn add" type="button" onClick={() => { setError(''); setNotice(''); setAddingProduct(true); }}>
            Add product
          </button>
        </div> : null}
      </div>
      {notice ? <p className="ok-note">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {(data?.errors || []).map((item) => (
        <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
      ))}
      {editable && data ? (
        <div className={`catalog-actions compare-actions ${selectedRows.length ? 'has-selection' : ''}`}>
          <label className="bulk-check">
            <input type="checkbox" checked={pageSelected} disabled={!rows.length} onChange={togglePage} />
            Select this page
          </label>
          <button className="btn ghost" type="button" disabled={selectingAll || !data.total} onClick={selectAllFiltered}>
            {selectingAll ? 'Selecting…' : `Select all ${data.total || 0} in this filter`}
          </button>
          {selectedRows.length ? (
            <>
              <button className="btn ghost" type="button" onClick={() => setSelected({})}>Clear selection</button>
              <span className="bulk-count">{selectedRows.length} selected</span>
              <span className="bulk-sep" />
              <button className="btn" type="button" disabled={!selectedDetails.length} onClick={() => openMerge(selectedDetails)}>
                Merge details{selectedDetails.length ? ` (${selectedDetails.length})` : ''}
              </button>
              <button className="btn ghost" type="button" disabled={!selectedRows.some((row) => row.both && row.details?.includes('description'))} onClick={() => openMerge(selectedRows.filter((row) => row.both && row.details?.includes('description')), 'description')}>
                Migrate description
              </button>
              <button className="btn ghost" type="button" disabled={!selectedPrices.length} onClick={() => openMatchPrice(selectedPrices)}>
                Make same price{selectedPrices.length ? ` (${selectedPrices.length})` : ''}
              </button>
              <button className="btn ghost" type="button" onClick={openBulkTranslate}>Translate to Arabic</button>
              <button className="btn send" type="button" onClick={openBulkSend}>Send selected to other store</button>
              <ExportExcel kind="compare" selected={selectedRows.map((row) => row.sku)} onError={setError} />
            </>
          ) : null}
        </div>
      ) : null}
      <div className="table-wrap" hidden={!data && loading}>
        {!data && loading ? null : (
        <table>
          <thead>
            <tr>
              <th>
                {editable ? (
                  <input type="checkbox" className="compare-check" aria-label="Select all products on this page" checked={pageSelected} disabled={!rows.length} onChange={togglePage} />
                ) : null}
              </th>
              <th>SKU</th>
              <th>Product</th>
              <th>Store1920</th>
              <th>Hamody</th>
              <th>Difference</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.sku} className={selected[row.sku] ? 'compare-picked' : undefined}>
                <td>
                  {editable ? (
                    <input type="checkbox" className="compare-check" aria-label={`Select ${row.sku}`} checked={Boolean(selected[row.sku])} onChange={() => toggleRow(row)} />
                  ) : null}
                </td>
                <td>
                  {row.sku}
                  {row.variantOnly ? <div className="variant-note">No main SKU on {STORE_NAMES[row.store1920 && !row.store1920.sku ? 'store1920' : 'hamody']}</div> : null}
                </td>
                <td>
                  {row.store1920?.image || row.hamody?.image
                    ? <img className="thumb" src={row.store1920?.image || row.hamody?.image} alt="" />
                    : null}
                  <div>{row.name}</div>
                  {row.variants?.length ? (
                    <ul className="variant-hits">
                      {row.variants.slice(0, 6).map((variant) => (
                        <li key={variant.sku}>
                          <b>{variant.sku}</b>{variant.label && variant.label !== variant.sku ? ` · ${variant.label}` : ''}
                          <span>
                            {['store1920', 'hamody'].filter((id) => variant[id]).map((id) => `${STORE_NAMES[id]} ${money(variant[id].price)}, stock ${variant[id].stock}`).join(' | ')}
                          </span>
                        </li>
                      ))}
                      {row.variants.length > 6 ? <li>+{row.variants.length - 6} more variants</li> : null}
                    </ul>
                  ) : null}
                </td>
                <td>
                  {row.store1920
                    ? <>{money(row.store1920.price)}<br /><span className="muted">Stock {row.store1920.stockQuantity}</span></>
                    : <span className="status bad">Missing</span>}
                </td>
                <td>
                  {row.hamody
                    ? <>{money(row.hamody.price)}<br /><span className="muted">Stock {row.hamody.stockQuantity}</span></>
                    : <span className="status bad">Missing</span>}
                </td>
                <td>
                  {row.both ? (
                    <>
                      <div className={row.priceMismatch ? 'bad' : 'good'}>
                        Price {row.priceDiff === 0 ? 'same' : money(row.priceDiff)}
                      </div>
                      <div className={row.stockMismatch ? 'bad' : 'good'}>
                        Stock {row.stockDiff === 0 ? 'same' : row.stockDiff}
                      </div>
                      {data.detailsReady ? (
                        <div className={row.details?.length ? 'bad' : 'good'} title={(row.details || []).map(detailLabel).join(', ')}>
                          Details {row.details?.length
                            ? `different: ${row.details.slice(0, 3).map(detailLabel).join(', ')}${row.details.length > 3 ? ` +${row.details.length - 3}` : ''}`
                            : 'same'}
                        </div>
                      ) : null}
                      {row.details?.includes('description') ? <span className="status warn">Description different</span> : null}
                    </>
                  ) : <span className="status warn">Only one store</span>}
                </td>
                <td>
                  <div className="row-actions">
                    <button className={`btn tiny${editable ? '' : ' ghost'}`} type="button" onClick={() => openEditor(row)}>
                      {!editable ? 'View product' : row.store1920 && row.hamody ? 'Edit both stores' : 'Edit product'}
                    </button>
                    {row.both && row.details?.length ? (
                      <button className="btn tiny ghost" type="button" onClick={() => openMerge([snapshot(row)])}>
                        {editable ? 'Merge details' : 'See differences'}
                      </button>
                    ) : null}
                    {editable && row.both && row.details?.includes('description') ? (
                      <button className="btn tiny ghost" type="button" onClick={() => openMerge([snapshot(row)], 'description')}>
                        Migrate description
                      </button>
                    ) : null}
                    {editable && row.both && row.priceMismatch && !row.variantOnly ? (
                      <button className="btn tiny ghost" type="button" onClick={() => openMatchPrice([row])}>
                        Make same price
                      </button>
                    ) : null}
                    {editable && (row.onlyStore1920 || row.onlyHamody) && row.variantOnly ? (
                      <small className="muted">Add a main SKU to send it</small>
                    ) : null}
                    {editable && (row.onlyStore1920 || row.onlyHamody) && !row.variantOnly ? (
                      <button className="btn tiny send" type="button" disabled={copyingSku === row.sku} onClick={() => copyRow(row)}>
                        {copyingSku === row.sku ? 'Sending…' : row.onlyStore1920 ? 'Send to Hamody' : 'Send to Store1920'}
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>
      <div className="pager" hidden={!data}>
        <button className="btn" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</button>
        <span>Page {data?.page || 1} of {data?.totalPages || 1} · {data?.total || 0} SKUs</span>
        <button className="btn" disabled={currentPage >= (data?.totalPages || 1)} onClick={() => setPage(currentPage + 1)}>Next</button>
      </div>

      {editListings ? (
        <ProductEditPanel
          listings={editListings}
          onClose={() => setEditListings(null)}
          onSaved={(message) => {
            setNotice(message);
            setEditListings(null);
            setSelected({});
            setForceRefresh(true);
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
            setForceRefresh(true);
            setReloadKey((value) => value + 1);
          }}
        />
      ) : null}

      {matchPrice ? (
        <MatchPriceModal
          title={matchPrice.title}
          items={matchPrice.items}
          scope="selected"
          countLabel={matchPrice.countLabel}
          defaultSource={matchPrice.defaultSource}
          onClose={() => setMatchPrice(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} prices could not be matched.`);
            setMatchPrice(null);
            setSelected({});
            reload();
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
            reload();
          }}
        />
      ) : null}

      {mergeRows ? (
        <MergeDetailsModal
          rows={mergeRows}
          editable={editable}
          focusGroup={mergeFocus || (mergeRows.some((row) => row.details?.includes(focusGroup)) ? focusGroup : '')}
          kicker={mergeFocus === 'description' ? 'Migrate description' : ''}
          title={mergeFocus === 'description'
            ? (mergeRows.length === 1
              ? `Migrate description for ${mergeRows[0].name || mergeRows[0].sku}`
              : `Migrate descriptions for ${mergeRows.length} products`)
            : ''}
          onClose={() => { setMergeRows(null); setMergeFocus(''); }}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) {
              const first = payload.errors[0];
              setError(`Some details could not be merged (${payload.errors.length}): ${first.sku ? `${first.sku}: ` : ''}${first.error}`);
            }
            setMergeRows(null);
            setMergeFocus('');
            setSelected({});
            reload();
          }}
        />
      ) : null}

      {pending ? (
        <SendPriceModal
          title={`Send to ${pending.onlyStore1920 ? 'Hamody' : 'Store1920'}`}
          items={[sendItemFromRow(pending)]}
          rule={sendRule}
          onRuleChange={setSendRule}
          copyOptions={copyOptions}
          onCopyOptionsChange={setCopyOptions}
          fromStore={sendItemFromRow(pending).fromStore}
          toStore={sendItemFromRow(pending).toStore}
          lockFromStore
          showSkuField
          sending={Boolean(copyingSku)}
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
                ? `Send ${bulkSend.count} missing ${bulkSend.count === 1 ? 'product' : 'products'}`
                : 'Send selected products'
          }
          items={bulkSend.items}
          count={bulkSend.count}
          rule={sendRule}
          onRuleChange={setSendRule}
          copyOptions={copyOptions}
          onCopyOptionsChange={setCopyOptions}
          fromStore={bulkSend.fromStore}
          toStore={bulkSend.toStore}
          lockFromStore
          alreadyOnTarget={bulkSend.alreadyOnTarget || 0}
          progressText={sendProgress}
          sending={copyingSku === 'bulk'}
          onCancel={() => setBulkSend(null)}
          onConfirm={confirmBulkSend}
        />
      ) : null}
    </Shell>
  );
}
