'use client';

import { useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { money, statusClass, when } from '@/lib/format';

function statusLabel(value) {
  if (!value || value === 'ALL') return 'All statuses';
  return String(value).replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function OrdersPage() {
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const filtersOn = store !== 'all' || status !== 'ALL' || Boolean(search);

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
    const params = new URLSearchParams({ store, q: search, status, page: String(page), limit: '20' });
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
  }, [store, search, status, page]);

  async function openOrder(order) {
    const response = await fetch(`/api/orders?storeId=${order.storeId}&orderId=${order.id}`);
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
            placeholder="Order number, customer, or phone"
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
        {filtersOn ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setStore('all');
              setStatus('ALL');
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
          {search ? ` · “${search}”` : ''}
        </p>
      ) : null}
      {loading ? <div className="loading slim">Updating orders…</div> : null}
      {(data?.errors || []).map((item) => (
        <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>
      ))}
      <div className="table-wrap">
        {!data ? <div className="loading">Loading orders from both stores…</div> : (
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Order</th>
                <th>Customer</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Total</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {(data?.orders || []).map((order) => (
                <tr key={`${order.storeId}-${order.id}`} onClick={() => openOrder(order)} style={{ cursor: 'pointer' }}>
                  <td><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                  <td>#{order.orderNumber || '—'}</td>
                  <td>{order.customer}<br /><span className="muted">{order.phone}</span></td>
                  <td>{order.paymentMethod || '—'}<br /><span className={`status ${order.isPaid ? 'ok' : 'warn'}`}>{order.isPaid ? 'Paid' : (order.paymentStatus || 'Unpaid')}</span></td>
                  <td><span className={`status ${statusClass(order.status)}`}>{statusLabel(order.status)}</span></td>
                  <td>{money(order.total)}</td>
                  <td>{when(order.createdAt)}</td>
                </tr>
              ))}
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
                <small>{selected.trackingId || selected.courier || 'No tracking yet'}</small>
              </div>
            </div>

            <div className="order-address">
              <span>Address</span>
              <p>{selected.addressLine || selected.city || 'No address saved'}</p>
            </div>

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
    </Shell>
  );
}
