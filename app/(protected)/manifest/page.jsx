'use client';

import { Fragment, useEffect, useState } from 'react';
import Shell from '@/components/Shell';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { AirwayBillModal, fetchAirwayBills } from '@/components/CourierPanel';
import { money, when } from '@/lib/format';
import { MANIFEST_PRESETS, fromDubaiInput, manifestBatches, presetRange } from '@/lib/manifestRange';

export default function ManifestPage() {
  const [preset, setPreset] = useState('today');
  const [range, setRange] = useState(() => presetRange('today'));
  const [store, setStore] = useState('all');
  const [courier, setCourier] = useState('all');
  const [layout, setLayout] = useState('warehouse');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [excluded, setExcluded] = useState(() => new Set());
  const [downloading, setDownloading] = useState(false);
  const [reload, setReload] = useState(0);
  const [bill, setBill] = useState(null);
  const [billBusy, setBillBusy] = useState(false);

  useEffect(() => {
    const start = fromDubaiInput(range.from);
    const end = fromDubaiInput(range.to);
    if (!start || !end || end <= start) {
      setError(!start || !end ? 'Choose a start and end date and time.' : 'The end time must be after the start time.');
      setData(null);
      setLoading(false);
      return undefined;
    }
    let ignore = false;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ store, from: range.from, to: range.to });
        const response = await fetch(`/api/manifest?${params}`);
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (ignore) return;
        if (!response.ok) throw new Error(payload.error || 'Could not load the manifest');
        setData({ ...payload, range, store });
        setExcluded(new Set());
      } catch (err) {
        if (!ignore) {
          setError(err.message);
          setData(null);
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [store, range, reload]);

  function choosePreset(value) {
    if (value === 'custom') return;
    setPreset(value);
    setRange(presetRange(value));
  }

  function editRange(key, value) {
    setPreset('custom');
    setRange((current) => ({ ...current, [key]: value }));
  }

  function refresh() {
    if (preset !== 'custom') setRange(presetRange(preset));
    setReload((value) => value + 1);
  }

  const all = data?.orders || [];
  const orders = courier === 'all' ? all : all.filter((order) => order.provider === courier);
  const included = orders.filter((order) => !excluded.has(order.key));
  const units = included.reduce((sum, order) => sum + order.lines.reduce((total, line) => total + line.quantity, 0), 0);
  const amount = included.reduce((sum, order) => sum + (order.amount || 0), 0);
  const pending = included.filter((order) => !order.awb).length;
  const counts = data?.counts || {};
  const batches = manifestBatches(orders);

  function toggle(key) {
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll(on) {
    setExcluded((current) => {
      const next = new Set(current);
      for (const order of orders) {
        if (on) next.delete(order.key);
        else next.add(order.key);
      }
      return next;
    });
  }

  async function download() {
    setDownloading(true);
    setError('');
    try {
      const response = await fetch('/api/manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data.range, store: data.store, courier, layout, keys: included.map((order) => order.key) }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Could not create the manifest');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'manifest.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  async function openBills() {
    setBillBusy(true);
    setError('');
    try {
      setBill(await fetchAirwayBills(included.map((order) => ({
        storeId: order.storeId,
        id: order.key.slice(order.storeId.length + 1),
        orderNumber: order.orderNumber,
        shipment: { provider: order.provider, awb: order.awb },
      }))));
    } catch (err) {
      setError(err.message);
    } finally {
      setBillBusy(false);
    }
  }

  const pickup = layout === 'pickup';
  const rangeLabel = data ? `${when(data.from)} – ${when(data.to)}` : '';

  return (
    <Shell title="Manifest" subtitle="Orders already sent to couriers. Choose a date and time, then download the manifest.">
      <div className="manifest-filters no-print">
        <div className="order-filter-group manifest-wide">
          <span>Sent during</span>
          <FilterChips value={preset} onChange={choosePreset} options={[...MANIFEST_PRESETS, ...(preset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : [])]} />
        </div>
        <label>
          From
          <input type="datetime-local" value={range.from} onChange={(event) => editRange('from', event.target.value)} />
        </label>
        <label>
          To
          <input type="datetime-local" value={range.to} onChange={(event) => editRange('to', event.target.value)} />
        </label>
        <div className="order-filter-group">
          <span>Store</span>
          <FilterChips
            value={store}
            onChange={setStore}
            options={[
              { value: 'all', label: 'All stores' },
              { value: 'store1920', label: 'Store1920' },
              { value: 'hamody', label: 'Hamody' },
            ]}
          />
        </div>
        <div className="order-filter-group">
          <span>Courier</span>
          <FilterChips
            value={courier}
            onChange={setCourier}
            options={[
              { value: 'all', label: `All (${counts.all || 0})` },
              { value: 'nextdrop', label: `Next Drop (${counts.nextdrop || 0})` },
              { value: 'waslah', label: `Waslah (${counts.waslah || 0})` },
              ...(counts.emx || courier === 'emx' ? [{ value: 'emx', label: `EMX (${counts.emx || 0})` }] : []),
            ]}
          />
        </div>
      </div>

      {error ? <p className="error no-print">{error}</p> : null}
      {(data?.errors || []).map((item) => <p className="error no-print" key={item.storeId}>{item.storeId}: {item.error}</p>)}
      {data?.truncated ? <p className="error no-print">Showing the first {all.length} orders. Choose a shorter range to see the rest.</p> : null}

      <div className="manifest-stats">
        <div><span>Orders sent</span><b>{included.length}</b></div>
        <div><span>Units</span><b>{units}</b></div>
        <div><span>Amount</span><b>{money(amount)}</b></div>
        <div><span>Time range (Dubai)</span><b className="small">{rangeLabel || '—'}</b></div>
      </div>

      <div className="bulk-bar courier-bulk no-print">
        <div className="manifest-layout">
          <DropDown
            ariaLabel="Manifest layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'warehouse', label: 'Warehouse manifest' },
              { value: 'pickup', label: 'Pickup manifest' },
            ]}
          />
        </div>
        <button className="btn" type="button" disabled={!included.length || downloading || loading} onClick={download}>
          {downloading ? 'Preparing Excel…' : `Download Excel (${included.length})`}
        </button>
        <button className="btn" type="button" disabled={!included.length || billBusy || loading} onClick={openBills}>
          {billBusy ? (included.length > 40 ? 'Queueing airway bills…' : 'Preparing airway bills…') : `Airway bills (${included.length}) in 1 PDF`}
        </button>
        <button className="btn ghost" type="button" disabled={!included.length || loading} onClick={() => window.print()}>Print / PDF</button>
        <button className="btn ghost" type="button" disabled={loading} onClick={refresh}>Refresh</button>
        {pending ? <span>{pending} order{pending === 1 ? '' : 's'} still waiting for an airway bill number</span> : null}
      </div>

      {batches.length > 1 ? (
        <div className="manifest-batches no-print">
          <span>Choose by send time</span>
          <button type="button" className={`pickup-chip ${included.length === orders.length ? 'active' : ''}`} onClick={() => toggleAll(true)}>All ({orders.length})</button>
          <button type="button" className={`pickup-chip ${!included.length ? 'active' : ''}`} onClick={() => toggleAll(false)}>None</button>
          {batches.map((batch) => {
            const on = batch.orders.every((order) => !excluded.has(order.key));
            return (
              <button
                key={batch.id}
                type="button"
                className={`pickup-chip ${on ? 'active' : ''}`}
                onClick={() => setExcluded((current) => {
                  const next = new Set(current);
                  for (const order of batch.orders) {
                    if (on) next.add(order.key);
                    else next.delete(order.key);
                  }
                  return next;
                })}
              >
                {when(batch.from)} · {batch.orders.length}
              </button>
            );
          })}
        </div>
      ) : null}

      {loading ? <div className="loading slim no-print">Loading sent orders…</div> : null}

      <div className="table-wrap manifest-table">
        {data && !orders.length ? (
          <div className="loading">No orders were sent to a courier in this time range.</div>
        ) : orders.length ? (
          <table>
            <thead>
              <tr>
                <th className="check-cell no-print">
                  <input type="checkbox" aria-label="Include all orders" checked={included.length === orders.length} onChange={(event) => toggleAll(event.target.checked)} />
                </th>
                <th>#</th>
                <th>Store</th>
                <th>Order</th>
                <th>Courier</th>
                {pickup ? <><th>AWB</th><th>SKU</th><th>Description</th><th>Qty</th><th>Amount</th></> : <><th>Customer</th><th>Product</th><th>Variant</th><th>Qty</th><th>SKU</th><th>AWB</th></>}
                <th>Sent at</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const on = !excluded.has(order.key);
                const span = order.lines.length;
                return (
                  <Fragment key={order.key}>
                    {order.lines.map((line, index) => (
                      <tr key={index} className={on ? '' : 'manifest-off'}>
                        {index === 0 ? (
                          <>
                            <td className="check-cell no-print" rowSpan={span}>
                              <input type="checkbox" aria-label={`Include order ${order.orderNumber}`} checked={on} onChange={() => toggle(order.key)} />
                            </td>
                            <td rowSpan={span}>{on ? included.indexOf(order) + 1 : '—'}</td>
                            <td rowSpan={span}><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                            <td rowSpan={span}>#{order.orderNumber || '—'}</td>
                            <td rowSpan={span}><span className={`courier-badge ${order.provider}`}>{order.courier}</span></td>
                            {pickup ? <td rowSpan={span} className="mono">{order.awb || 'Pending'}</td> : <td rowSpan={span}>{order.customer}<br /><span className="muted">{order.phone}</span></td>}
                          </>
                        ) : null}
                        {pickup ? (
                          <><td>{line.sku || '—'}</td><td>{line.product}</td><td>{line.quantity}</td></>
                        ) : (
                          <>
                            <td>{line.product}</td>
                            <td>{[line.variant, line.color, line.size].filter(Boolean).join(' · ') || '—'}</td>
                            <td>{line.quantity}</td>
                            <td>{line.sku || '—'}</td>
                          </>
                        )}
                        {index === 0 ? (
                          <>
                            {pickup ? <td rowSpan={span}>{money(order.amount)}</td> : <td rowSpan={span} className="mono">{order.awb || 'Pending'}</td>}
                            <td rowSpan={span}>{when(order.sentAt)}</td>
                          </>
                        ) : null}
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
      {bill ? <AirwayBillModal bill={bill} onClose={() => setBill(null)} /> : null}
    </Shell>
  );
}
