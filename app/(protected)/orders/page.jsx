'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import CourierPanel, { AirwayBillModal, BulkPickupModal, ShipModal, fetchAirwayBill } from '@/components/CourierPanel';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { money, statusClass, when } from '@/lib/format';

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
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [courier, setCourier] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [checked, setChecked] = useState([]);
  const [shipOrders, setShipOrders] = useState(null);
  const [pickupOrders, setPickupOrders] = useState(null);
  const [bills, setBills] = useState([]);
  const [billBusy, setBillBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const filtersOn = store !== 'all' || status !== 'ALL' || courier !== 'all' || Boolean(search);

  const updateOrder = useCallback((next, message) => {
    if (!next) return;
    const key = orderKey(next);
    setSelected((current) => (current && orderKey(current) === key ? next : current));
    setData((current) => (current ? { ...current, orders: current.orders.map((row) => (orderKey(row) === key ? next : row)) } : current));
    if (message) setNotice(message);
  }, []);

  const rows = data?.orders || [];
  const picked = rows.filter((order) => checked.includes(orderKey(order)));
  const shippable = picked.filter((order) => order.shipment?.canShip);
  const labelled = picked.filter((order) => order.shipment?.labelReady);
  const pickable = picked.filter((order) => order.shipment?.canPickup);

  function toggle(order) {
    const key = orderKey(order);
    setChecked((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  }

  async function openBills(orders) {
    setError('');
    setBillBusy(orders.length === 1 ? orderKey(orders[0]) : 'bulk');
    const groups = {};
    for (const order of orders) {
      const key = `${order.storeId}:${order.shipment.provider}`;
      (groups[key] ||= []).push(order);
    }
    const files = [];
    const problems = [];
    for (const group of Object.values(groups)) {
      const first = group[0];
      try {
        const file = await fetchAirwayBill(first.storeId, group.map((order) => order.id));
        files.push({ ...file, title: group.length === 1 ? `Order #${first.orderNumber} · ${first.shipment.awb || first.shipment.providerName}` : `${first.storeName} · ${first.shipment.providerName} · ${group.length} orders` });
        if (first.shipment.provider === 'waslah') {
          for (const order of group) {
            const response = await fetch(`/api/orders/courier?storeId=${order.storeId}&orderId=${order.id}`);
            const payload = await response.json().catch(() => ({}));
            updateOrder(payload.order);
          }
        }
      } catch (err) {
        problems.push(err.message);
      }
    }
    setBills(files);
    setError(problems.join(' '));
    setBillBusy('');
  }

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
    setChecked([]);
    const params = new URLSearchParams({ store, q: search, status, courier, page: String(page), limit: '20' });
    fetch(`/api/orders?${params}`)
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
  }, [store, search, status, courier, page]);

  async function openOrder(order) {
    const response = await fetch(`/api/orders/courier?storeId=${order.storeId}&orderId=${order.id}`);
    const payload = await response.json().catch(() => ({}));
    setSelected(payload.order || order);
  }

  return (
    <Shell title="Orders" subtitle="See Store1920 and Hamody orders together, or filter by store.">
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
        {filtersOn ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setStore('all');
              setStatus('ALL');
              setCourier('all');
              setQ('');
              setSearch('');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        ) : null}
      </div>
      {filtersOn ? (
        <p className="order-filter-note">
          Showing {store === 'all' ? 'both stores' : store === 'hamody' ? 'Hamody' : 'Store1920'}
          {status !== 'ALL' ? ` · ${statusLabel(status)}` : ''}
          {courier !== 'all' ? ` · ${COURIER_FILTERS.find((item) => item.value === courier)?.label}` : ''}
          {search ? ` · “${search}”` : ''}
        </p>
      ) : null}
      {loading ? <div className="loading slim">Updating orders…</div> : null}
      {(data?.errors || []).map((item) => (
        <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
      ))}
      <div className="manifest-link">
        <Link className="btn tiny ghost" href="/reports/orders">Orders report</Link>
        <Link className="btn tiny ghost" href="/manifest">Today’s sent orders &amp; manifest</Link>
      </div>
      {notice ? <p className="courier-note good-note">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p> : null}
      {error ? <p className="error">{error}</p> : null}
      {picked.length ? (
        <div className="bulk-bar courier-bulk">
          <span>{picked.length} selected</span>
          {shippable.length ? <button className="btn tiny" type="button" onClick={() => setShipOrders(shippable)}>{`Send ${shippable.length} to courier`}</button> : null}
          {labelled.length ? <button className="btn tiny ghost" type="button" disabled={Boolean(billBusy)} onClick={() => openBills(labelled)}>{billBusy === 'bulk' ? 'Loading airway bills…' : `Airway bills (${labelled.length})`}</button> : null}
          {pickable.length ? <button className="btn tiny ghost" type="button" onClick={() => setPickupOrders(pickable)}>{`Schedule pickup (${pickable.length})`}</button> : null}
          {!shippable.length && !labelled.length && !pickable.length ? <span>No courier actions for these orders</span> : null}
          <button className="btn tiny ghost" type="button" onClick={() => setChecked([])}>Clear</button>
        </div>
      ) : null}
      <div className="table-wrap">
        {!data ? <div className="loading">Loading orders from both stores…</div> : (
          <table>
            <thead>
              <tr>
                <th className="check-cell">
                  <input
                    type="checkbox"
                    aria-label="Select all orders on this page"
                    checked={rows.length > 0 && picked.length === rows.length}
                    onChange={(event) => setChecked(event.target.checked ? rows.map(orderKey) : [])}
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
                      <input type="checkbox" aria-label={`Select order ${order.orderNumber}`} checked={checked.includes(key)} onChange={() => toggle(order)} />
                    </td>
                    <td><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                    <td>#{order.orderNumber || '—'}</td>
                    <td>{order.customer}<br /><span className="muted">{order.phone}</span></td>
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
                      {shipment.canShip ? (
                        <button className="btn tiny" type="button" onClick={(event) => { event.stopPropagation(); setShipOrders([order]); }}>Send to courier</button>
                      ) : null}
                      {shipment.labelReady ? (
                        <button className="link-btn" type="button" disabled={Boolean(billBusy)} onClick={(event) => { event.stopPropagation(); openBills([order]); }}>
                          {billBusy === key ? 'Loading…' : 'Airway bill'}
                        </button>
                      ) : null}
                      {!shipment.provider && !shipment.canShip ? <span className="muted">—</span> : null}
                    </td>
                    <td>{money(order.total)}</td>
                    <td>{when(order.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="pager">
        <button className="btn" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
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
      {bills[0] ? <AirwayBillModal key={bills[0].url} bill={bills[0]} onClose={() => setBills((current) => current.slice(1))} /> : null}
    </Shell>
  );
}
