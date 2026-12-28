'use client';

import { useEffect, useRef, useState } from 'react';
import StockSync, { useStockSync } from '@/components/StockSync';
import Shell from '@/components/Shell';
import FilterChips from '@/components/FilterChips';
import SendPriceModal from '@/components/SendPriceModal';
import ProductEditPanel from '@/components/ProductEditPanel';
import { useCanEdit } from '@/components/Access';
import MatchPriceModal from '@/components/MatchPriceModal';
import DropDown from '@/components/DropDown';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import { money } from '@/lib/format';
import { DEFAULT_COPY_OPTIONS, otherStoreId } from '@/lib/copyOptions';
import { previewSend, sendInBatches } from '@/lib/sendClient';

const EMPTY_RULE = { mode: 'keep', unit: 'percent', value: '' };
const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };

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
  const [matchRow, setMatchRow] = useState(null);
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
      if (liveRef.current === query) setData(payload);
    } catch {
      // The next stock change refreshes again.
    }
  }, loading || Boolean(editListings || addingProduct || matchRow || pending || bulkSend));

  const stats = data?.stats;
  const rows = data?.rows || [];
  const priceDiffs = data?.priceDiffs || [];
  const priceGapValue = match.startsWith('price:') ? match : 'price';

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

  function toggleRow(sku) {
    setSelected((current) => ({ ...current, [sku]: !current[sku] }));
  }

  function openBulkSend() {
    const items = rows.filter((row) => selected[row.sku] && (row.onlyStore1920 || row.onlyHamody)).map(sendItemFromRow);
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
    <Shell title="Compare products" subtitle="Match by SKU, edit price and details, and send a missing product to the other store in one click." actions={<StockSync status={stockSync} />}>
      <LoadProgress progress={progress} />
      <div className="stats stats-5">
        <div className="stat teal"><span>Same SKU on both</span><b>{stats?.both ?? '—'}</b></div>
        <div className="stat violet"><span>Price different</span><b>{stats?.priceMismatch ?? '—'}</b></div>
        <div className="stat orange"><span>Only Store1920</span><b>{stats?.onlyStore1920 ?? '—'}</b></div>
        <div className="stat blue"><span>Only Hamody</span><b>{stats?.onlyHamody ?? '—'}</b></div>
        <div className="stat pink"><span>Missing on one store</span><b>{stats?.missing ?? '—'}</b></div>
      </div>
      <div className="toolbar filters">
        <FilterChips
          value={match.startsWith('price') ? 'price' : match}
          onChange={(value) => { setMatch(value); setPage(1); }}
          options={[
            { value: 'all', label: 'All SKUs' },
            { value: 'both', label: 'On both stores' },
            { value: 'missing', label: 'Missing on one store' },
            { value: 'price', label: 'Price mismatch' },
            { value: 'stock', label: 'Stock mismatch' },
            { value: 'store1920', label: 'Only Store1920' },
            { value: 'hamody', label: 'Only Hamody' },
          ]}
        />
        {priceDiffs.length ? (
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
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search SKU or product name" />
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
          <button className="btn send" type="button" onClick={openBulkSend}>Send selected to other store</button>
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
      <div className="table-wrap" hidden={!data && loading}>
        {!data && loading ? null : (
        <table>
          <thead>
            <tr>
              <th></th>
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
              <tr key={row.sku}>
                <td>
                  {editable && (row.onlyStore1920 || row.onlyHamody) ? (
                    <input type="checkbox" checked={Boolean(selected[row.sku])} onChange={() => toggleRow(row.sku)} />
                  ) : null}
                </td>
                <td>{row.sku}</td>
                <td>
                  {row.store1920?.image || row.hamody?.image
                    ? <img className="thumb" src={row.store1920?.image || row.hamody?.image} alt="" />
                    : null}
                  <div>{row.name}</div>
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
                    </>
                  ) : <span className="status warn">Only one store</span>}
                </td>
                <td>
                  <div className="row-actions">
                    <button className={`btn tiny${editable ? '' : ' ghost'}`} type="button" onClick={() => openEditor(row)}>
                      {!editable ? 'View product' : row.store1920 && row.hamody ? 'Edit both stores' : 'Edit product'}
                    </button>
                    {editable && row.both && row.priceMismatch ? (
                      <button className="btn tiny ghost" type="button" onClick={() => { setError(''); setNotice(''); setMatchRow(row); }}>
                        Make same price
                      </button>
                    ) : null}
                    {editable && (row.onlyStore1920 || row.onlyHamody) ? (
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
        <button className="btn" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <span>Page {data?.page || 1} of {data?.totalPages || 1} · {data?.total || 0} SKUs</span>
        <button className="btn" disabled={page >= (data?.totalPages || 1)} onClick={() => setPage((value) => value + 1)}>Next</button>
      </div>

      {editListings ? (
        <ProductEditPanel
          listings={editListings}
          onClose={() => setEditListings(null)}
          onSaved={(message) => {
            setNotice(message);
            setEditListings(null);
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

      {matchRow ? (
        <MatchPriceModal
          title={`Make ${matchRow.name || matchRow.sku} the same price`}
          items={[{ storeId: 'store1920', productId: matchRow.store1920.id }]}
          scope="selected"
          countLabel={`${matchRow.sku || 'No SKU'} · Choose which store price to keep.`}
          defaultSource={Number(matchRow.hamody?.price) > Number(matchRow.store1920?.price) ? 'hamody' : 'store1920'}
          onClose={() => setMatchRow(null)}
          onDone={(message, payload) => {
            setNotice(message);
            if (payload?.errors?.length) setError(`${payload.errors.length} prices could not be matched.`);
            setMatchRow(null);
            setForceRefresh(true);
            setReloadKey((value) => value + 1);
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
