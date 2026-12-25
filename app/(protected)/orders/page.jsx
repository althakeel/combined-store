'use client';

import { useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import FilterChips from '@/components/FilterChips';
import { money, statusClass, when } from '@/lib/format';

export default function OrdersPage() {
  const [store, setStore] = useState('all');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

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
    const payload = await response.json();
    setSelected(payload.order || order);
  }

  return (
    <Shell title="Orders" subtitle="See Store1920 and Hamody orders together, or filter by store.">
      <div className="toolbar filters">
        <FilterChips
          value={store}
          onChange={(value) => { setStore(value); setPage(1); }}
          options={[
            { value: 'all', label: 'All stores' },
            { value: 'store1920', label: 'Store1920' },
            { value: 'hamody', label: 'Hamody' },
          ]}
        />
        <FilterChips
          value={status}
          onChange={(value) => { setStatus(value); setPage(1); }}
          options={[
            { value: 'ALL', label: 'All statuses' },
            ...((data?.statuses || []).map((value) => ({ value, label: value }))),
          ]}
        />
        <input
          value={q}
          onChange={(event) => setQ(event.target.value)}
          placeholder="Search order, name, phone"
        />
      </div>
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
                  <td><span className={`status ${statusClass(order.status)}`}>{order.status}</span></td>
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
          <div className="panel" onClick={(event) => event.stopPropagation()}>
            <h2>{selected.storeName} #{selected.orderNumber}</h2>
            <p>{selected.customer} · {selected.phone}<br />{selected.email}<br />{selected.city}</p>
            <p><span className={`status ${statusClass(selected.status)}`}>{selected.status}</span> · {selected.paymentMethod} · {money(selected.total)}</p>
            <p className="muted">{when(selected.createdAt)}</p>
            <table>
              <thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Price</th></tr></thead>
              <tbody>
                {(selected.items || []).map((item, index) => (
                  <tr key={`${item.sku}-${index}`}>
                    <td>{item.name}</td>
                    <td>{item.sku || '—'}</td>
                    <td>{item.quantity}</td>
                    <td>{money(item.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p><a href={selected.dashboardUrl} target="_blank" rel="noreferrer">Open store orders dashboard</a></p>
            <button className="btn" onClick={() => setSelected(null)}>Close</button>
          </div>
        </div>
      ) : null}
    </Shell>
  );
}
