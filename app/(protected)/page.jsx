'use client';

import { useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import { money, statusClass, when } from '@/lib/format';

export default function OverviewPage() {
  const [store, setStore] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;
    fetch(`/api/overview?store=${store}`)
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
      .catch(() => {
        if (!ignore) setError('Could not load overview');
      });
    return () => { ignore = true; };
  }, [store]);

  const totals = data?.totals;

  return (
    <Shell title="Overview" subtitle="Orders and products from Store1920 and Hamody in one colorful workspace.">
      <div className="tabs" style={{ marginBottom: 16 }}>
        {['all', 'store1920', 'hamody'].map((value) => (
          <button key={value} className={store === value ? 'active' : ''} onClick={() => setStore(value)}>
            {value === 'all' ? 'All stores' : value === 'store1920' ? 'Store1920' : 'Hamody'}
          </button>
        ))}
      </div>
      {error ? <div className="error">{error}</div> : null}
      <div className="stats">
        <div className="stat blue"><span>Orders</span><b>{totals?.orders ?? '—'}</b></div>
        <div className="stat teal"><span>Today orders</span><b>{totals?.todayOrders ?? '—'}</b></div>
        <div className="stat orange"><span>Products</span><b>{totals?.products ?? '—'}</b></div>
        <div className="stat violet"><span>Today revenue</span><b>{totals ? money(totals.todayRevenue) : '—'}</b></div>
      </div>
      <div className="grid-2">
        {['store1920', 'hamody'].map((id) => {
          const item = data?.stores?.[id];
          return (
            <div className={`store-card ${id}`} key={id}>
              <h2>{id === 'store1920' ? 'Store1920' : 'Hamody'}</h2>
              {!item ? <div className="skeleton" /> : null}
              {item && !item.ok ? <p className="error">{item.error}</p> : null}
              {item?.ok ? (
                <div className="mini-grid">
                  <div className="mini"><span>Orders</span><b>{item.stats.orders}</b></div>
                  <div className="mini"><span>Products</span><b>{item.stats.products}</b></div>
                  <div className="mini"><span>Pending</span><b>{item.stats.pendingOrders}</b></div>
                  <div className="mini"><span>Low stock</span><b>{item.stats.lowStock}</b></div>
                  <div className="mini"><span>Revenue</span><b>{money(item.stats.revenue)}</b></div>
                  <div className="mini"><span>Today</span><b>{money(item.stats.todayRevenue)}</b></div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="table-wrap">
        {!data ? <div className="loading">Loading latest orders…</div> : (
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Order</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Total</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentOrders || []).map((order) => (
                <tr key={`${order.storeId}-${order.id}`}>
                  <td><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                  <td>#{order.orderNumber || '—'}</td>
                  <td>{order.customer}</td>
                  <td><span className={`status ${statusClass(order.status)}`}>{order.status}</span></td>
                  <td>{money(order.total)}</td>
                  <td>{when(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
