'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import { useCanEdit } from '@/components/Access';
import CourierPanel, { AirwayBillModal, BulkPickupModal, ShipModal, ManifestPicker, fetchAirwayBills, reloadOrder } from '@/components/CourierPanel';
import FilterChips from '@/components/FilterChips';
import useHubSearch from '@/components/useHubSearch';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import DropDown from '@/components/DropDown';
import { money, statusClass, when } from '@/lib/format';
import { ORDER_TIME_PRESETS, fromDubaiInput, presetRange } from '@/lib/manifestRange';

const ANY_TIME = { from: '', to: '' };
const PAGE_SIZES = [20, 50, 100, 200];

function statusLabel(value) {
  if (!value || value === 'ALL') return 'All statuses';
  return String(value).replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const COURIER_FILTERS = [
  { value: 'all', label: 'All couriers' },
  { value: 'none', label: 'Not sent to courier' },
  { value: 'nextdrop', label: 'Next Drop' },
  { value: 'waslah', label: 'Waslah' },
];

const orderKey = (order) => `${order.storeId}-${order.id}`;

export default function OrdersPage() {
  const editable = useCanEdit();
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [courier, setCourier] = useState('all');
  const [duplicates, setDuplicates] = useState('all');
  const [timePreset, setTimePreset] = useState('all');
  const [range, setRange] = useState(ANY_TIME);
  const [appliedRange, setAppliedRange] = useState(ANY_TIME);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState([]);
  const [shipOrders, setShipOrders] = useState(null);
  const [pickupOrders, setPickupOrders] = useState(null);
  const [bill, setBill] = useState(null);
  const [manifestFor, setManifestFor] = useState(null);
  const [billBusy, setBillBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const rangeStart = fromDubaiInput(range.from);
  const rangeEnd = fromDubaiInput(range.to);
  const rangeError = rangeStart && rangeEnd && rangeEnd <= rangeStart ? 'The end time must be after the start time.' : '';
  const timeOn = Boolean(appliedRange.from || appliedRange.to);
  const filtersOn = store !== 'all' || status !== 'ALL' || courier !== 'all' || duplicates !== 'all' || timePreset !== 'all' || Boolean(search);

  function chooseTime(value) {
    setTimePreset(value);
    if (value === 'custom') {
      if (!range.from && !range.to) {
        const next = presetRange('today');
        setRange(next);
        setAppliedRange(next);
        setPage(1);
      }
      return;
    }
    const next = value === 'all' ? ANY_TIME : presetRange(value);
    setRange(next);
    setAppliedRange(next);
    setPage(1);
  }

  function editRange(key, value) {
    setTimePreset('custom');
    setRange((current) => ({ ...current, [key]: value }));
  }

  useEffect(() => {
    if (rangeError || (range.from === appliedRange.from && range.to === appliedRange.to)) return undefined;
    const timer = setTimeout(() => {
      setAppliedRange(range);
      setPage(1);
    }, 500);
    return () => clearTimeout(timer);
  }, [range, appliedRange, rangeError]);

  const updateOrder = useCallback((next, message) => {
    if (!next) return;
    const key = orderKey(next);
    setSelected((current) => (current && orderKey(current) === key ? next : current));
    setData((current) => (current ? { ...current, orders: current.orders.map((row) => (orderKey(row) === key ? next : row)) } : current));
    setPicked((current) => (current.some((row) => orderKey(row) === key) ? current.map((row) => (orderKey(row) === key ? next : row)) : current));
    if (message) setNotice(message);
  }, []);

  const rows = data?.orders || [];
  const checked = new Set(picked.map(orderKey));
  const pickedHere = rows.filter((order) => checked.has(orderKey(order))).length;
  const pickedElsewhere = picked.length - pickedHere;
  const shippable = editable ? picked.filter((order) => order.shipment?.canShip) : [];
  const labelled = picked.filter((order) => order.shipment?.labelReady);
  const pickable = editable ? picked.filter((order) => order.shipment?.canPickup) : [];
  const sentPicked = picked.filter((order) => ['nextdrop', 'waslah', 'emx'].includes(order.shipment?.provider));

  function toggle(order) {
    const key = orderKey(order);
    setPicked((current) => (current.some((row) => orderKey(row) === key) ? current.filter((row) => orderKey(row) !== key) : [...current, order]));
  }

  function togglePage(on) {
    const here = new Set(rows.map(orderKey));
    setPicked((current) => {
      const others = current.filter((row) => !here.has(orderKey(row)));
      return on ? [...others, ...rows] : others;
    });
  }

  async function openBills(orders) {
    setError('');
    setBillBusy(orders.length === 1 ? orderKey(orders[0]) : 'bulk');
    try {
      setBill(await fetchAirwayBills(orders));
      const waslah = orders.filter((order) => order.shipment.provider === 'waslah');
      (await Promise.all(waslah.map(reloadOrder))).forEach((order) => updateOrder(order));
    } catch (err) {
      setError(err.message);
    } finally {
      setBillBusy('');
    }
  }

  const ready = useHubSearch(setQ, setSearch);

  useEffect(() => {
    const url = new URL(window.location.href);
    const initialStore = url.searchParams.get('store');
    if (initialStore === 'store1920' || initialStore === 'hamody') {
      setStore(initialStore);
      url.searchParams.delete('store');
      window.history.replaceState(window.history.state, '', url.pathname + url.search);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    if (!ready) return undefined;
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ store, q: search, status, courier, duplicates, page: String(page), limit: String(pageSize) });
    if (appliedRange.from) params.set('from', appliedRange.from);
    if (appliedRange.to) params.set('to', appliedRange.to);
    loadWithProgress(`/api/orders?${params}`, controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted && payload) {
          setData(payload);
          const fresh = new Map((payload.orders || []).map((row) => [orderKey(row), row]));
          setPicked((current) => (current.length ? current.map((row) => fresh.get(orderKey(row)) || row) : current));
          setError((current) => (current === 'Could not load orders' ? '' : current));
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        failProgress();
        setError('Could not load orders');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [ready, store, search, status, courier, duplicates, appliedRange, page, pageSize, loadWithProgress, failProgress]);

  async function openOrder(order) {
    setSelected((await reloadOrder(order)) || order);
  }

  return (
    <Shell
      title="Orders"
      subtitle="See Store1920 and Hamody orders together, or filter by store."
      actions={(
        <>
          <Link className="btn ghost" href="/reports/orders">Orders report</Link>
          <Link className="btn ghost" href="/manifest">Today’s sent orders &amp; manifest</Link>
        </>
      )}
    >
      <div className="order-filters">
        <label>
          Search
          <input
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Order number, customer, phone, or AWB"
          />
        </label>
        <div className="order-filter-group">
          <span>Store</span>
          <FilterChips
            value={store}
            onChange={(value) => { setStore(value); setPage(1); }}
            options={[
              { value: 'all', label: 'All stores' },
              { value: 'store1920', label: 'Store1920' },
              { value: 'hamody', label: 'Hamody' },
            ]}
          />
        </div>
        <label>
          Status
          <DropDown
            ariaLabel="Order status"
            value={status}
            onChange={(value) => { setStatus(value); setPage(1); }}
            options={[
              { value: 'ALL', label: 'All statuses' },
              ...((data?.statuses || []).map((value) => ({ value, label: statusLabel(value) }))),
            ]}
          />
        </label>
        <label>
          Courier
          <DropDown
            ariaLabel="Courier"
            value={courier}
            onChange={(value) => { setCourier(value); setPage(1); }}
            options={COURIER_FILTERS}
          />
        </label>
        <div className="order-filter-group">
          <span>Duplicates</span>
          <FilterChips
            value={duplicates}
            onChange={(value) => { setDuplicates(value); setPage(1); }}
            options={[
              { value: 'all', label: 'All orders' },
              { value: 'only', label: 'Duplicate orders' },
            ]}
          />
        </div>
        {filtersOn ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setStore('all');
              setStatus('ALL');
              setCourier('all');
              setDuplicates('all');
              chooseTime('all');
              setQ('');
              setSearch('');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        ) : null}
        <div className="order-time">
          <div className="order-filter-group">
            <span>Order time (Dubai)</span>
            <FilterChips value={timePreset} onChange={chooseTime} options={ORDER_TIME_PRESETS} />
          </div>
          <label>
            From
            <input type="datetime-local" aria-label="Orders from" value={range.from} onChange={(event) => editRange('from', event.target.value)} />
          </label>
          <label>
            To
            <input type="datetime-local" aria-label="Orders to" value={range.to} onChange={(event) => editRange('to', event.target.value)} />
          </label>
          {rangeError ? <p className="error">{rangeError}</p> : null}
        </div>
      </div>
      {filtersOn ? (
        <p className="order-filter-note">
          Showing {store === 'all' ? 'both stores' : store === 'hamody' ? 'Hamody' : 'Store1920'}
          {timeOn ? ` · ${timePreset !== 'custom' ? `${ORDER_TIME_PRESETS.find((item) => item.value === timePreset)?.label} (` : ''}${appliedRange.from ? when(fromDubaiInput(appliedRange.from)) : 'Start'} – ${appliedRange.to ? when(fromDubaiInput(appliedRange.to)) : 'Now'}${timePreset !== 'custom' ? ')' : ''}` : ''}
          {status !== 'ALL' ? ` · ${statusLabel(status)}` : ''}
          {courier !== 'all' ? ` · ${COURIER_FILTERS.find((item) => item.value === courier)?.label}` : ''}
          {duplicates === 'only' ? ' · Duplicate orders' : ''}
          {search ? ` · “${search}”` : ''}
        </p>
      ) : null}
      <LoadProgress progress={progress} />
      {(data?.errors || []).map((item) => (
        <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
      ))}
      {notice ? <p className="courier-note good-note">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p> : null}
      {error ? <p className="error">{error}</p> : null}
      {picked.length ? (
        <div className="bulk-bar courier-bulk">
          <span>{picked.length} selected{pickedElsewhere ? ` (${pickedElsewhere} on other pages or filters)` : ''}</span>
          {shippable.length ? <button className="btn tiny" type="button" onClick={() => setShipOrders(shippable)}>{`Send ${shippable.length} to courier`}</button> : null}
          {labelled.length ? <button className="btn tiny ghost" type="button" disabled={Boolean(billBusy)} onClick={() => openBills(labelled)}>{billBusy === 'bulk' ? (labelled.length > 40 ? 'Queueing airway bills…' : 'Loading airway bills…') : labelled.length > 1 ? `Airway bills (${labelled.length}) in 1 PDF` : 'Airway bill (1)'}</button> : null}
          {pickable.length ? <button className="btn tiny ghost" type="button" onClick={() => setPickupOrders(pickable)}>{`Schedule pickup (${pickable.length})`}</button> : null}
          {sentPicked.length ? <button className="btn tiny" type="button" onClick={() => setManifestFor(sentPicked)}>{`Download manifest (${sentPicked.length})`}</button> : null}
          {!shippable.length && !labelled.length && !pickable.length && !sentPicked.length ? <span>No courier actions for these orders</span> : null}
          <button className="btn tiny ghost" type="button" onClick={() => setPicked([])}>Clear selection</button>
        </div>
      ) : null}
      <div className="order-list-bar">
        <span>
          {data?.total ? `Showing ${(data.page - 1) * data.limit + 1}–${(data.page - 1) * data.limit + rows.length} of ${data.total} orders` : ''}
        </span>
        <button className="btn tiny manifest-open" type="button" onClick={() => setManifestFor(sentPicked)}>Download manifest &amp; airway bills</button>
        <label className="page-size">
          Orders per page
          <DropDown
            ariaLabel="Orders per page"
            value={String(pageSize)}
            onChange={(value) => { setPageSize(Number(value)); setPage(1); }}
            options={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
          />
        </label>
      </div>
      <div className="table-wrap" hidden={!data && loading}>
        {!data ? (loading ? null : <div className="loading">Orders are not available.</div>) : (
          <table>
            <thead>
              <tr>
                <th className="check-cell">
                  <input
                    type="checkbox"
                    aria-label="Select all orders on this page"
                    checked={rows.length > 0 && pickedHere === rows.length}
                    ref={(input) => { if (input) input.indeterminate = pickedHere > 0 && pickedHere < rows.length; }}
                    onChange={(event) => togglePage(event.target.checked)}
                  />
                </th>
                <th>Store</th>
                <th>Order</th>
                <th>Customer</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Courier</th>
                <th>Total</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((order) => {
                const shipment = order.shipment || {};
                const key = orderKey(order);
                return (
                  <tr key={key} onClick={() => openOrder(order)} style={{ cursor: 'pointer' }}>
                    <td className="check-cell" onClick={(event) => event.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select order ${order.orderNumber}`} checked={checked.has(key)} onChange={() => toggle(order)} />
                    </td>
                    <td><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                    <td className="order-no">#{order.orderNumber || '—'}</td>
                    <td>
                      {order.customer}<br /><span className="muted">{order.phone}</span>
                      {order.duplicate ? <><br /><span className="status warn dup-tag">Duplicate · {order.duplicate.label}</span></> : null}
                    </td>
                    <td>{order.paymentMethod || '—'}<br /><span className={`status ${order.isPaid ? 'ok' : 'warn'}`}>{order.isPaid ? 'Paid' : (order.paymentStatus || 'Unpaid')}</span></td>
                    <td><span className={`status ${statusClass(order.status)}`}>{statusLabel(order.status)}</span></td>
                    <td className="courier-cell">
                      {shipment.provider ? (
                        <>
                          <span className={`courier-badge ${shipment.provider}`}>{shipment.providerName || 'Courier'}</span>
                          <span className="mono">{shipment.awb || 'AWB pending'}</span>
                          {shipment.liveStatus ? <small className="muted">{shipment.liveStatus}</small> : null}
                        </>
                      ) : null}
                      {editable && shipment.canShip ? (
                        <button className="btn tiny" type="button" onClick={(event) => { event.stopPropagation(); setShipOrders([order]); }}>Send to courier</button>
                      ) : null}
                      {shipment.labelReady ? (
                        <button className="link-btn" type="button" disabled={Boolean(billBusy)} onClick={(event) => { event.stopPropagation(); openBills([order]); }}>
                          {billBusy === key ? 'Loading…' : 'Airway bill'}
                        </button>
                      ) : null}
                      {!shipment.provider && (!shipment.canShip || !editable) ? <span className="muted">—</span> : null}
                    </td>
                    <td className="order-total">{money(order.total)}</td>
                    <td className="muted">{when(order.createdAt)}</td>
                  </tr>
                );
              })}
              {!rows.length ? <tr><td colSpan={9} className="loading">No orders match these filters.</td></tr> : null}
            </tbody>
          </table>
        )}
      </div>
      <div className="pager" hidden={!data}>
        <button className="btn ghost" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <span>Page {data?.page || 1} of {data?.totalPages || 1} · {data?.total || 0} orders</span>
        <button className="btn" disabled={page >= (data?.totalPages || 1)} onClick={() => setPage((value) => value + 1)}>Next</button>
      </div>
      {selected ? (
        <div className="drawer" onClick={() => setSelected(null)}>
          <div className="panel order-panel" onClick={(event) => event.stopPropagation()}>
            <div className="order-head">
              <div>
                <p className="send-kicker">{selected.storeName}</p>
                <h2>Order #{selected.orderNumber}</h2>
                <p className="muted">{when(selected.createdAt)}</p>
              </div>
              <span className={`status ${statusClass(selected.status)}`}>{statusLabel(selected.status)}</span>
            </div>

            <div className="order-grid">
              <div>
                <span>Customer</span>
                <b>{selected.customer}</b>
                <small>{selected.phone}{selected.alternatePhone ? ` · ${selected.alternatePhone}` : ''}</small>
                <small>{selected.email || 'No email'}</small>
                {selected.duplicate ? <small className="dup-note">Duplicate · {selected.duplicate.label}</small> : null}
              </div>
              <div>
                <span>Payment</span>
                <b>{selected.paymentMethod || '—'}</b>
                <small className={selected.isPaid ? 'good' : 'bad'}>{selected.isPaid ? 'Paid' : (selected.paymentStatus || 'Unpaid')}</small>
              </div>
              <div>
                <span>Delivery</span>
                <b>{selected.customerPickup ? 'Customer pickup' : (selected.shippingMethod || 'Delivery')}</b>
                <small>{selected.shipment?.awb || selected.trackingId || selected.courier || 'No tracking yet'}</small>
              </div>
            </div>

            <div className="order-address">
              <span>Address</span>
              <p>{selected.addressLine || selected.city || 'No address saved'}</p>
            </div>

            <CourierPanel key={orderKey(selected)} order={selected} onChange={updateOrder} />

            <div className="order-items">
              {(selected.items || []).map((item, index) => (
                <article key={`${item.sku}-${index}`} className="order-item">
                  {item.image ? <img src={item.image} alt="" /> : <div className="order-photo empty" />}
                  <div>
                    {item.productUrl ? <a href={item.productUrl} target="_blank" rel="noreferrer">{item.name}</a> : <b>{item.name}</b>}
                    <small>{[item.brand, item.sku || 'No SKU', item.variant].filter(Boolean).join(' · ')}</small>
                    {item.lineStatus ? <small>Line status: {item.lineStatus}{item.lineStatusNote ? ` · ${item.lineStatusNote}` : ''}</small> : null}
                  </div>
                  <div className="order-item-price">
                    <b>{money(item.lineTotal || item.price)}</b>
                    <small>{item.quantity} × {money(item.price)}</small>
                  </div>
                </article>
              ))}
              {!selected.items?.length ? <p className="muted">No products on this order.</p> : null}
            </div>

            <div className="order-totals">
              <div><span>Items</span><b>{selected.itemCount || 0}</b></div>
              <div><span>Shipping</span><b>{money(selected.shippingFee)}</b></div>
              <div><span>COD fee</span><b>{money(selected.codFee)}</b></div>
              {selected.walletDiscount ? <div><span>Wallet</span><b>−{money(selected.walletDiscount)}</b></div> : null}
              <div><span>Total</span><b>{money(selected.total)}</b></div>
            </div>

            <p><a href={selected.dashboardUrl} target="_blank" rel="noreferrer">Open store orders dashboard</a></p>
            <button className="btn" onClick={() => setSelected(null)}>Close</button>
          </div>
        </div>
      ) : null}
      {shipOrders ? <ShipModal orders={shipOrders} onClose={() => setShipOrders(null)} onDone={updateOrder} /> : null}
      {pickupOrders ? <BulkPickupModal orders={pickupOrders} onClose={() => setPickupOrders(null)} onDone={updateOrder} /> : null}
      {manifestFor ? <ManifestPicker initial={manifestFor} onClose={() => setManifestFor(null)} onOrderChange={updateOrder} /> : null}
      {bill ? <AirwayBillModal key={bill.url} bill={bill} onClose={() => setBill(null)} /> : null}
    </Shell>
  );
}
