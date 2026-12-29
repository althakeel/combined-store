'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import DropDown from '@/components/DropDown';
import { useCanEdit } from '@/components/Access';
import { money, when } from '@/lib/format';
import { dubaiInput, manifestBatches, presetRange } from '@/lib/manifestRange';

export const COURIERS = {
  nextdrop: { name: 'Next Drop', detail: 'Creates the airway bill right away.' },
  waslah: { name: 'Waslah', detail: 'Ships with EMX. Schedule a pickup after sending.' },
};

const configCache = {};

function loadConfig(storeId) {
  if (!configCache[storeId]) {
    configCache[storeId] = fetch(`/api/orders/courier?storeId=${storeId}`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Could not load couriers');
        return payload.config;
      })
      .catch((error) => {
        delete configCache[storeId];
        throw error;
      });
  }
  return configCache[storeId];
}

function useCourierConfig(storeId) {
  const [state, setState] = useState({ config: null, error: '' });
  useEffect(() => {
    let ignore = false;
    loadConfig(storeId)
      .then((config) => { if (!ignore) setState({ config, error: '' }); })
      .catch((error) => { if (!ignore) setState({ config: null, error: error.message }); });
    return () => { ignore = true; };
  }, [storeId]);
  return state;
}

function errorText(payload, fallback) {
  const parts = [payload?.error || fallback, payload?.hint, ...(payload?.issues || [])].filter(Boolean);
  return [...new Set(parts)].join(' ');
}

export async function courierAction(order, body) {
  const response = await fetch('/api/orders/courier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId: order.storeId, orderId: order.id, ...body }),
  });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again.');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(errorText(payload, 'Courier request failed'));
  return payload;
}

export async function fetchAirwayBill(storeId, orderIds) {
  const response = await fetch('/api/orders/courier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'label', storeId, orderIds, confirm: true }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(errorText(payload, 'Could not load the airway bill'));
  }
  const blob = await response.blob();
  const name = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'airway-bill.pdf';
  return { url: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), name };
}

export async function fetchAirwayBills(orders) {
  if (orders.length === 1) {
    const order = orders[0];
    const file = await fetchAirwayBill(order.storeId, [order.id]);
    return { ...file, count: 1, missing: [], title: `Order #${order.orderNumber}${order.shipment?.awb ? ` · ${order.shipment.awb}` : ''}` };
  }
  const response = await fetch('/api/orders/courier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'labels', orders: orders.map((order) => ({ storeId: order.storeId, orderId: order.id })), confirm: true }),
  });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again.');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(errorText(payload, 'Could not load the airway bills'));
  }
  const blob = await response.blob();
  const name = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'airway-bills.pdf';
  const count = Number(response.headers.get('x-labels-included')) || orders.length;
  let missing = [];
  try {
    missing = JSON.parse(decodeURIComponent(response.headers.get('x-labels-missing') || '[]')).map((item) => {
      const order = orders.find((row) => row.storeId === item.storeId && row.id === item.orderId);
      return `#${order?.orderNumber || item.orderId}: ${item.error}`;
    });
  } catch {
    missing = [];
  }
  return { url: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), name, count, missing, title: `${count} airway bill${count === 1 ? '' : 's'} in one PDF` };
}

export function downloadBill(bill) {
  const link = document.createElement('a');
  link.href = bill.url;
  link.download = bill.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export async function reloadOrder(order) {
  const response = await fetch(`/api/orders/courier?storeId=${order.storeId}&orderId=${order.id}`).catch(() => null);
  const payload = response?.ok ? await response.json().catch(() => ({})) : {};
  return payload.order || null;
}

function Modal({ title, kicker, onClose, busy, wide, children }) {
  return createPortal(
    <div className="send-overlay courier-overlay" onClick={() => { if (!busy) onClose(); }}>
      <div className={`send-card ${wide ? 'awb-card' : 'send-card-wide'}`} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        {kicker ? <p className="send-kicker">{kicker}</p> : null}
        <h2>{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function AirwayBillModal({ bill, onClose, keepUrl = false }) {
  const close = () => {
    onClose();
    if (!keepUrl) setTimeout(() => URL.revokeObjectURL(bill.url), 1000);
  };
  return (
    <Modal title={bill.count > 1 ? 'Airway bills' : 'Airway bill'} kicker={bill.title} onClose={close} wide>
      {(bill.missing || []).map((item) => <p className="error" key={item}>{item}</p>)}
      <iframe className="awb-frame" src={bill.url} title="Airway bill" />
      <div className="send-actions">
        <button className="btn ghost" type="button" onClick={close}>Close</button>
        <a className="btn ghost" href={bill.url} target="_blank" rel="noreferrer">Open in new tab</a>
        <a className="btn" href={bill.url} download={bill.name}>Download PDF</a>
      </div>
    </Modal>
  );
}

const MANIFEST_LAYOUTS = [
  { value: 'warehouse', label: 'Warehouse manifest' },
  { value: 'pickup', label: 'Pickup manifest' },
];

export async function downloadManifest(orders, layout = 'warehouse') {
  const response = await fetch('/api/manifest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout, orders: orders.map((order) => ({ storeId: order.storeId, orderId: order.id })) }),
  });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again.');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(errorText(payload, 'Could not create the manifest'));
  }
  const url = URL.createObjectURL(await response.blob());
  const name = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'manifest.xlsx';
  downloadBill({ url, name });
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function ManifestDownload({ orders, layout, onLayout, disabled }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  async function download() {
    setBusy(true);
    setNote('');
    setError('');
    try {
      await downloadManifest(orders, layout);
      setNote(`Manifest for ${orders.length} order${orders.length === 1 ? '' : 's'} downloaded.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="courier-box">
      <h4>Manifest</h4>
      <div className="manifest-download">
        <DropDown ariaLabel="Manifest layout" value={layout} onChange={onLayout} options={MANIFEST_LAYOUTS} disabled={busy} />
        <button className="btn" type="button" disabled={busy || disabled || !orders.length} onClick={download}>
          {busy ? 'Preparing manifest…' : 'Download manifest'}
        </button>
      </div>
      {note ? <p className="courier-note good-note">{note}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

export function ManifestPicker({ initial = [], onClose, onOrderChange }) {
  const [day, setDay] = useState('today');
  const [orders, setOrders] = useState(null);
  const [chosen, setChosen] = useState(() => new Set(initial.map((order) => `${order.storeId}-${order.id}`)));
  const [layout, setLayout] = useState('warehouse');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState([]);
  const [bill, setBill] = useState(null);
  const [known, setKnown] = useState(() => Object.fromEntries(initial.map((order) => [`${order.storeId}-${order.id}`, order])));

  useEffect(() => {
    let ignore = false;
    setOrders(null);
    setError('');
    const range = day === 'recent' ? { from: dubaiInput(Date.now() - 7 * 86400000), to: dubaiInput(Date.now() + 60000) } : presetRange(day);
    fetch(`/api/manifest?${new URLSearchParams({ store: 'all', ...range })}`)
      .then(async (response) => {
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Could not load sent orders');
        if (ignore) return;
        setOrders(payload.orders || []);
        setKnown((current) => {
          const next = { ...current };
          for (const order of payload.orders || []) {
            next[order.key] = { orderNumber: order.orderNumber, shipment: { provider: order.provider, awb: order.awb } };
          }
          return next;
        });
        if (payload.errors?.length) setError(payload.errors.map((item) => `${item.storeId}: ${item.error}`).join(' '));
      })
      .catch((err) => {
        if (ignore) return;
        setOrders([]);
        setError(err.message);
      });
    return () => { ignore = true; };
  }, [day]);

  const batches = useMemo(() => manifestBatches(orders || []), [orders]);
  const needle = search.trim().toLowerCase();
  const visible = batches
    .map((batch) => ({
      ...batch,
      shown: needle ? batch.orders.filter((order) => [order.orderNumber, order.awb, order.customer, order.phone].some((value) => String(value || '').toLowerCase().includes(needle))) : batch.orders,
    }))
    .filter((batch) => batch.shown.length);

  function setMany(list, on) {
    setNote('');
    setChosen((current) => {
      const next = new Set(current);
      for (const order of list) {
        if (on) next.add(order.key);
        else next.delete(order.key);
      }
      return next;
    });
  }

  const selected = [...chosen].map((key) => {
    const split = key.indexOf('-');
    return { ...known[key], storeId: key.slice(0, split), id: key.slice(split + 1) };
  });

  async function download(kind) {
    setBusy(kind);
    setError('');
    setNote('');
    setMissing([]);
    const done = [];
    try {
      if (kind !== 'bills') {
        await downloadManifest(selected, layout);
        done.push(`Manifest for ${selected.length} order${selected.length === 1 ? '' : 's'} downloaded.`);
      }
      if (kind !== 'manifest') {
        const file = await fetchAirwayBills(selected);
        setMissing(file.missing);
        setBill(file);
        const waslah = selected.filter((order) => order.shipment?.provider === 'waslah');
        if (onOrderChange && waslah.length) (await Promise.all(waslah.map(reloadOrder))).forEach((order) => order && onOrderChange(order));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setNote(done.join(' '));
      setBusy('');
    }
  }

  return (
    <Modal kicker="Manifest & airway bills" title="Choose sent orders" onClose={onClose} busy={Boolean(busy)}>
      <div className="pickup-row">
        {[['today', 'Sent today'], ['yesterday', 'Sent yesterday'], ['recent', 'Last 7 days']].map(([value, label]) => (
          <button key={value} type="button" className={`pickup-chip ${day === value ? 'active' : ''}`} onClick={() => setDay(value)}>{label}</button>
        ))}
      </div>
      <input className="manifest-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search order number, AWB, or customer" aria-label="Search sent orders" />
      <div className="manifest-pick-head">
        <b>{selected.length} selected</b>
        <button type="button" className="link-btn" disabled={!orders?.length} onClick={() => setMany(visible.flatMap((batch) => batch.shown), true)}>Select all</button>
        <button type="button" className="link-btn" disabled={!selected.length} onClick={() => { setChosen(new Set()); setNote(''); }}>Clear</button>
      </div>
      <div className="manifest-pick">
        {!orders ? <p className="muted">Loading sent orders…</p> : null}
        {orders && !visible.length ? <p className="muted">No sent orders found.</p> : null}
        {visible.map((batch) => {
          const count = batch.shown.filter((order) => chosen.has(order.key)).length;
          const all = count === batch.shown.length;
          return (
            <section key={batch.id}>
              <label className="manifest-batch">
                <input type="checkbox" checked={all} ref={(input) => { if (input) input.indeterminate = count > 0 && !all; }} onChange={(event) => setMany(batch.shown, event.target.checked)} />
                <b>Sent {when(batch.from)}</b>
                <span>{count}/{batch.shown.length} order{batch.shown.length === 1 ? '' : 's'}</span>
              </label>
              {batch.shown.map((order) => (
                <label key={order.key} className="manifest-row">
                  <input type="checkbox" checked={chosen.has(order.key)} onChange={(event) => setMany([order], event.target.checked)} />
                  <b>#{order.orderNumber}</b>
                  <span>{order.storeName} · {order.customer}</span>
                  <small className="mono">{order.awb || 'AWB pending'}</small>
                </label>
              ))}
            </section>
          );
        })}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {note ? <p className="courier-note good-note">{note}</p> : null}
      {!bill ? missing.map((item) => <p className="error" key={item}>{item}</p>) : null}
      <div className="manifest-pick-layout">
        <span>Manifest layout</span>
        <DropDown ariaLabel="Manifest layout" value={layout} onChange={setLayout} options={MANIFEST_LAYOUTS} disabled={Boolean(busy)} />
      </div>
      <div className="manifest-pick-actions">
        <button className="btn" type="button" disabled={Boolean(busy) || !selected.length} onClick={() => download('manifest')}>
          {busy === 'manifest' ? 'Preparing manifest…' : `Download manifest (${selected.length})`}
        </button>
        <button className="btn" type="button" disabled={Boolean(busy) || !selected.length} onClick={() => download('bills')}>
          {busy === 'bills' ? (selected.length > 40 ? 'Queueing airway bills…' : 'Preparing airway bills…') : `Airway bills (${selected.length}) in 1 PDF`}
        </button>
      </div>
      <div className="send-actions">
        <button className="btn ghost" type="button" disabled={Boolean(busy)} onClick={onClose}>Close</button>
        <button className="btn ghost" type="button" disabled={Boolean(busy) || !selected.length} onClick={() => download('both')}>
          {busy === 'both' ? (selected.length > 40 ? 'Queueing both…' : 'Preparing both…') : 'Manifest + airway bills'}
        </button>
      </div>
      {bill ? <AirwayBillModal bill={bill} onClose={() => setBill(null)} /> : null}
    </Modal>
  );
}

function billReady(order) {
  const shipment = order?.shipment;
  if (!shipment?.labelReady) return false;
  return shipment.provider !== 'waslah' || shipment.pickupRequested || Boolean(shipment.awb);
}

export function ShipModal({ orders, courier: initial = '', reship = false, onClose, onDone }) {
  const [courier, setCourier] = useState(initial);
  const [checked, setPreview] = useState(null);
  const preview = checked?.courier === courier ? checked : null;
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [failures, setFailures] = useState([]);
  const [finished, setFinished] = useState(false);
  const [sentOrders, setSentOrders] = useState([]);
  const [autoChoice, setAutoDownload] = useState(null);
  const autoDownload = autoChoice ?? (courier !== 'waslah' && orders.length > 1);
  const [bill, setBill] = useState(null);
  const [billBusy, setBillBusy] = useState(false);
  const [billError, setBillError] = useState('');
  const [viewBill, setViewBill] = useState(false);
  const [pickupOpen, setPickupOpen] = useState(false);
  const [autoManifest, setAutoManifest] = useState(false);
  const [layout, setLayout] = useState('warehouse');
  const [manifestNote, setManifestNote] = useState('');
  const [single] = useState(() => (orders.length === 1 ? orders[0] : null));
  const { config, error: configError } = useCourierConfig(orders[0].storeId);

  useEffect(() => {
    if (!single || !courier) return undefined;
    let ignore = false;
    setPreview(null);
    setError('');
    setChecking(true);
    courierAction(single, { action: 'preview', courier, reship })
      .then((payload) => { if (!ignore) setPreview({ ...payload, courier }); })
      .catch((err) => { if (!ignore) setError(err.message); })
      .finally(() => { if (!ignore) setChecking(false); });
    return () => { ignore = true; };
  }, [single, courier, reship]);

  function closeDone() {
    if (bill) setTimeout(() => URL.revokeObjectURL(bill.url), 1000);
    onClose();
  }

  function replaceSent(next) {
    if (!next) return;
    setSentOrders((current) => current.map((order) => (order.storeId === next.storeId && order.id === next.id
      ? { ...next, shipment: { ...next.shipment, pickupRequested: Boolean(next.shipment?.pickupRequested || order.shipment?.pickupRequested) } }
      : order)));
    onDone(next);
  }

  async function loadBills(list, download = true) {
    const ready = list.filter(billReady);
    if (!ready.length) {
      setBillError('No airway bills are ready yet. Schedule a pickup and try again.');
      return;
    }
    setBillBusy(true);
    setBillError('');
    try {
      const file = await fetchAirwayBills(ready);
      setBill((current) => {
        if (current) URL.revokeObjectURL(current.url);
        return file;
      });
      if (download) downloadBill(file);
      const waslah = ready.filter((order) => order.shipment.provider === 'waslah');
      (await Promise.all(waslah.map(reloadOrder))).forEach(replaceSent);
    } catch (err) {
      setBillError(err.message);
    } finally {
      setBillBusy(false);
    }
  }

  async function schedulePickups(pickup) {
    setBusy(true);
    const failed = [];
    const next = [];
    for (const [index, order] of sentOrders.entries()) {
      setProgress(`Scheduling ${index + 1} of ${sentOrders.length}…`);
      if (!order.shipment?.canPickup || order.shipment.pickupRequested) {
        next.push(order);
        continue;
      }
      try {
        const payload = await courierAction(order, { action: 'pickup', pickup, confirm: true });
        const updated = payload.order || order;
        next.push({ ...updated, shipment: { ...updated.shipment, pickupRequested: true } });
        onDone(payload.order, payload.message);
      } catch (err) {
        next.push(order);
        failed.push(`#${order.orderNumber}: ${err.message}`);
      }
    }
    setSentOrders(next);
    setBusy(false);
    setProgress('');
    setFailures((current) => [...current, ...failed]);
    if (!failed.length) setPickupOpen(false);
    setBill(null);
    if (autoDownload && next.some(billReady)) await loadBills(next);
  }

  async function send() {
    setBusy(true);
    setError('');
    const failed = [];
    const done = [];
    for (const [index, order] of orders.entries()) {
      setProgress(`Sending ${index + 1} of ${orders.length}…`);
      try {
        const payload = await courierAction(order, { action: 'ship', courier, reship, confirm: true });
        done.push(payload.order || order);
        onDone(payload.order, payload.message);
      } catch (err) {
        failed.push(`#${order.orderNumber}: ${err.message}`);
      }
    }
    setBusy(false);
    setProgress('');
    setFailures(failed);
    if (single && failed.length) return;
    setSentOrders(done);
    setFinished(true);
    if (failed.length) setError(`${done.length} sent, ${failed.length} failed.`);
    if (!done.length) return;
    if (autoManifest) {
      downloadManifest(done, layout)
        .then(() => setManifestNote(`Manifest for ${done.length} order${done.length === 1 ? '' : 's'} downloaded.`))
        .catch((err) => setFailures((current) => [...current, `Manifest: ${err.message}`]));
    }
    if (courier === 'waslah') setPickupOpen(true);
    else if (autoDownload) await loadBills(done);
  }

  const blocked = !courier || busy || checking || finished || (single && (!preview || preview.issues?.length));
  const readyCount = sentOrders.filter(billReady).length;
  const needsPickup = sentOrders.some((order) => order.shipment?.canPickup && !order.shipment.pickupRequested);

  if (finished && sentOrders.length) {
    return (
      <Modal kicker={COURIERS[courier].name} title={single ? `Order #${single.orderNumber} sent` : `${sentOrders.length} of ${orders.length} orders sent`} onClose={closeDone} busy={busy || billBusy}>
        <div className="courier-summary courier-list">
          {sentOrders.map((order) => (
            <span key={`${order.storeId}-${order.id}`}>#{order.orderNumber} · {order.storeName} · {order.customer} · {order.shipment?.awb || 'Airway bill pending'}</span>
          ))}
        </div>
        {error ? <p className="error">{error}</p> : null}
        {failures.map((item) => <p className="error" key={item}>{item}</p>)}
        {pickupOpen && needsPickup ? (
          <div className="courier-box">
            <h4>{single ? 'Schedule pickup' : 'Schedule pickup for these orders'}</h4>
            <p className="muted">Schedule a pickup to get the EMX airway bills.</p>
            <PickupForm config={config} busy={busy} onSubmit={schedulePickups} label="Schedule pickup" />
            {busy ? <p className="muted">{progress}</p> : null}
          </div>
        ) : null}
        {billBusy ? <p className="muted">Preparing one PDF with {readyCount} airway bills…</p> : null}
        {bill && !billBusy ? <p className="courier-note good-note">{bill.count} airway bill{bill.count === 1 ? '' : 's'} combined into one PDF.</p> : null}
        {(bill?.missing || []).map((item) => <p className="error" key={item}>{item}</p>)}
        {billError ? <p className="error">{billError}</p> : null}
        {manifestNote ? <p className="courier-note good-note">{manifestNote}</p> : null}
        <ManifestDownload orders={sentOrders} layout={layout} onLayout={setLayout} disabled={busy || billBusy} />
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={busy || billBusy} onClick={closeDone}>Close</button>
          {bill ? <button className="btn ghost" type="button" disabled={billBusy} onClick={() => setViewBill(true)}>Preview PDF</button> : null}
          {bill?.missing?.length ? <button className="btn ghost" type="button" disabled={billBusy} onClick={() => loadBills(sentOrders)}>Try again</button> : null}
          <button className="btn" type="button" disabled={busy || billBusy || (!readyCount && !bill)} onClick={() => (bill ? downloadBill(bill) : loadBills(sentOrders))}>
            {billBusy ? 'Preparing PDF…' : (bill?.count || readyCount) ? `Download ${bill?.count || readyCount} airway bill${(bill?.count || readyCount) === 1 ? '' : 's'} (1 PDF)` : single ? 'Download airway bill' : 'Download airway bills (1 PDF)'}
          </button>
        </div>
        {viewBill && bill ? <AirwayBillModal bill={bill} keepUrl onClose={() => setViewBill(false)} /> : null}
      </Modal>
    );
  }

  return (
    <Modal
      kicker={reship ? 'Reship order' : 'Send to courier'}
      title={single ? `Order #${single.orderNumber}` : `${orders.length} orders`}
      onClose={onClose}
      busy={busy}
    >
      {single ? (
        <div className="courier-summary">
          <b>{single.storeName} · {single.customer}</b>
          <span>{single.addressLine || single.city}</span>
          <span>{single.paymentMethod || 'Payment'} · {money(single.total)} · {single.itemCount} item{single.itemCount === 1 ? '' : 's'}</span>
        </div>
      ) : (
        <div className="courier-summary courier-list">
          {orders.map((order) => <span key={`${order.storeId}-${order.id}`}>#{order.orderNumber} · {order.storeName} · {order.customer} · {money(order.total)}</span>)}
        </div>
      )}

      {!reship ? (
        <div className="courier-choices">
          {Object.entries(COURIERS).map(([key, item]) => {
            const off = config && !config[key];
            return (
              <button key={key} type="button" className={`courier-choice ${key} ${courier === key ? 'active' : ''}`} disabled={busy || finished || off} onClick={() => setCourier(key)}>
                <b>{item.name}</b>
                <small>{off ? 'Not set up on this store' : item.detail}</small>
              </button>
            );
          })}
        </div>
      ) : <p className="send-note">This creates a new Next Drop airway bill for this order.</p>}

      {configError ? <p className="error">{configError}</p> : null}
      {checking ? <p className="muted">Checking order details…</p> : null}
      {preview?.issues?.length ? <p className="error">{preview.issues.join(' ')}</p> : null}
      {preview?.fields?.length ? (
        <details className="courier-preview">
          <summary>Details that will be sent to {COURIERS[courier].name}</summary>
          <dl>
            {preview.fields.map((field, index) => (
              <div key={`${field.label}-${index}`}><dt>{field.label}</dt><dd>{field.value}</dd></div>
            ))}
          </dl>
        </details>
      ) : null}
      {!finished ? (
        <>
          <label className="awb-auto">
            <input type="checkbox" checked={autoDownload} disabled={busy} onChange={(event) => setAutoDownload(event.target.checked)} />
            {single
              ? (courier === 'waslah' ? 'Download the airway bill after scheduling pickup' : 'Download the airway bill after sending')
              : (courier === 'waslah' ? 'Download all airway bills in one PDF after scheduling pickup' : 'Download all airway bills in one PDF after sending')}
          </label>
          <div className="manifest-auto">
            <label className="awb-auto">
              <input type="checkbox" checked={autoManifest} disabled={busy} onChange={(event) => setAutoManifest(event.target.checked)} />
              Download the manifest after sending
            </label>
            {autoManifest ? <DropDown ariaLabel="Manifest layout" value={layout} onChange={setLayout} options={MANIFEST_LAYOUTS} disabled={busy} /> : null}
          </div>
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      {failures.map((item) => <p className="error" key={item}>{item}</p>)}

      <div className="send-actions">
        <button className="btn ghost" type="button" disabled={busy} onClick={onClose}>{finished ? 'Close' : 'Cancel'}</button>
        {!finished ? (
          <button className="btn" type="button" disabled={Boolean(blocked)} onClick={send}>
            {busy ? progress : courier ? `Send to ${COURIERS[courier].name}` : 'Choose a courier'}
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

function pickupDays() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
  const base = new Date(`${today}T12:00:00Z`);
  return Array.from({ length: 6 }, (_, offset) => {
    const day = new Date(base.getTime() + offset * 86400000);
    const weekday = day.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
    return {
      value: day.toISOString().slice(0, 10),
      label: day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      hint: offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : weekday,
      disabled: day.getUTCDay() === 0,
    };
  });
}

export function PickupForm({ config, initial, busy, onSubmit, label = 'Schedule pickup' }) {
  const days = useMemo(pickupDays, []);
  const [pickup, setPickup] = useState(() => ({
    type: initial?.type === 'dropoff' ? 'dropoff' : 'pickup',
    pickup_date: days.find((day) => day.value === initial?.date && !day.disabled)?.value || days.find((day) => !day.disabled).value,
    pickup_time: initial?.time || config?.pickupTime || '09:00-21:00',
    pickup_vehicle: initial?.vehicle || config?.pickupVehicle || 'motorcycle',
  }));
  const set = (key, value) => setPickup((current) => ({ ...current, [key]: value }));
  const choice = (key, value, text) => (
    <button key={value} type="button" className={`pickup-chip ${pickup[key] === value ? 'active' : ''}`} onClick={() => set(key, value)}>{text}</button>
  );

  return (
    <div className="pickup-form">
      <div className="pickup-row">{choice('type', 'pickup', 'Pickup by courier')}{choice('type', 'dropoff', 'Dropoff')}</div>
      {pickup.type === 'pickup' ? (
        <>
          <span className="courier-label">Pickup date</span>
          <div className="pickup-row">
            {days.map((day) => (
              <button key={day.value} type="button" disabled={day.disabled} className={`pickup-chip ${pickup.pickup_date === day.value ? 'active' : ''}`} onClick={() => set('pickup_date', day.value)}>
                {day.label}<small>{day.hint}</small>
              </button>
            ))}
          </div>
          <span className="courier-label">Time</span>
          <DropDown
            ariaLabel="Pickup time"
            value={pickup.pickup_time}
            onChange={(value) => set('pickup_time', value)}
            options={[
              { value: '09:00-21:00', label: 'Working hours (09:00 – 21:00)' },
              { value: '09:00-14:00', label: 'Morning (09:00 – 14:00)' },
              { value: '14:00-21:00', label: 'Afternoon / evening (14:00 – 21:00)' },
            ]}
          />
          <span className="courier-label">Vehicle</span>
          <div className="pickup-row">
            {choice('pickup_vehicle', 'motorcycle', 'Motorcycle')}
            {choice('pickup_vehicle', 'car', 'Car')}
            {choice('pickup_vehicle', 'van', 'Truck')}
          </div>
        </>
      ) : <p className="muted">You will take the parcel to an EMX / Waslah dropoff point.</p>}
      <button className="btn" type="button" disabled={busy} onClick={() => onSubmit(pickup)}>{busy ? 'Scheduling…' : label}</button>
    </div>
  );
}

export function BulkPickupModal({ orders, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState([]);
  const [scheduled, setScheduled] = useState([]);
  const [billBusy, setBillBusy] = useState(false);
  const [billNote, setBillNote] = useState('');
  const [layout, setLayout] = useState('warehouse');
  const { config } = useCourierConfig(orders[0].storeId);
  async function submit(pickup) {
    setBusy(true);
    const failed = [];
    const done = [];
    for (const order of orders) {
      try {
        const payload = await courierAction(order, { action: 'pickup', pickup, confirm: true });
        done.push(payload.order || order);
        onDone(payload.order, payload.message);
      } catch (err) {
        failed.push(`#${order.orderNumber}: ${err.message}`);
      }
    }
    setBusy(false);
    setErrors(failed);
    setScheduled(done);
  }
  async function download() {
    setBillBusy(true);
    setBillNote('');
    try {
      const file = await fetchAirwayBills(scheduled);
      downloadBill(file);
      setTimeout(() => URL.revokeObjectURL(file.url), 10000);
      setBillNote(`${file.count} airway bill${file.count === 1 ? '' : 's'} downloaded in one PDF.`);
      setErrors(file.missing);
      (await Promise.all(scheduled.map(reloadOrder))).forEach((order) => order && onDone(order));
    } catch (err) {
      setErrors([err.message]);
    } finally {
      setBillBusy(false);
    }
  }
  const finished = scheduled.length > 0;
  return (
    <Modal kicker="Waslah · EMX" title={finished ? `Pickup scheduled for ${scheduled.length} order${scheduled.length === 1 ? '' : 's'}` : `Schedule pickup for ${orders.length} order${orders.length === 1 ? '' : 's'}`} onClose={onClose} busy={busy || billBusy}>
      {!finished ? <PickupForm config={config} busy={busy} onSubmit={submit} /> : null}
      {billNote ? <p className="courier-note good-note">{billNote}</p> : null}
      {errors.map((item) => <p className="error" key={item}>{item}</p>)}
      {finished ? <ManifestDownload orders={scheduled} layout={layout} onLayout={setLayout} disabled={billBusy} /> : null}
      <div className="send-actions">
        <button className="btn ghost" type="button" disabled={busy || billBusy} onClick={onClose}>Close</button>
        {finished ? <button className="btn" type="button" disabled={billBusy} onClick={download}>{billBusy ? 'Preparing PDF…' : `Download ${scheduled.length} airway bill${scheduled.length === 1 ? '' : 's'} (1 PDF)`}</button> : null}
      </div>
    </Modal>
  );
}

function eventTone(status) {
  const value = String(status || '').toLowerCase();
  if (/undeliver|not delivered|no response|failed|attempt/.test(value)) return 'warn';
  if (/\bdelivered\b|pod|settled/.test(value)) return 'ok';
  if (/cancel|fail|return|exception|lost|damaged|rto/.test(value)) return 'bad';
  if (/out|dispatch|collection/.test(value)) return 'info';
  if (/warehouse|reached|sorting|transit|arrived/.test(value)) return 'indigo';
  if (/pick/.test(value)) return 'purple';
  if (/confirm|processing|label|new shipment|on hold|awb/.test(value)) return 'warn';
  return 'plain';
}

function eventWhen(value) {
  if (!value) return 'Update';
  return Number.isNaN(Date.parse(value)) ? value : when(value);
}

function Timeline({ events }) {
  if (!events?.length) return <p className="muted">No tracking events yet.</p>;
  return (
    <ol className="track-list">
      {events.map((event, index) => (
        <li key={`${event.time}-${event.status}-${index}`} className={`track-event ${eventTone(event.status)} ${index === 0 ? 'latest' : ''}`}>
          <div className="track-head">
            <b>{String(event.status || 'Update').replaceAll('_', ' ')}</b>
            <time>{eventWhen(event.time)}</time>
          </div>
          {event.location ? <span>{event.location}</span> : null}
          {event.remarks ? <em>{event.remarks}</em> : null}
          {event.by ? <span>By {event.by}</span> : null}
          {event.deliveredTo ? <span className="good">Received by {event.deliveredTo}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export default function CourierPanel({ order, onChange }) {
  const editable = useCanEdit();
  const raw = order.shipment || {};
  const shipment = editable ? raw : { ...raw, canShip: false, canPickup: false, canReship: false, canCancel: false };
  const { config, error: configError } = useCourierConfig(order.storeId);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [ship, setShip] = useState(null);
  const [bill, setBill] = useState(null);
  const [ask, setAsk] = useState(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkId, setLinkId] = useState('');
  const [pickupOpen, setPickupOpen] = useState(false);
  const shipped = ['nextdrop', 'waslah', 'emx', 'other'].includes(shipment.provider);

  useEffect(() => {
    if (!shipped || shipment.terminal) return undefined;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const response = await fetch(`/api/orders/courier?storeId=${order.storeId}&orderId=${order.id}`).catch(() => null);
      const payload = response?.ok ? await response.json().catch(() => null) : null;
      if (payload?.order) onChange(payload.order);
    }, 30000);
    return () => clearInterval(timer);
  }, [order.storeId, order.id, shipped, shipment.terminal, onChange]);

  async function run(action, body = {}) {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      const payload = await courierAction(order, { action, confirm: true, ...body });
      if (payload.order) onChange(payload.order);
      setNotice(payload.message || 'Done.');
      if (action === 'pickup') setPickupOpen(false);
      if (action === 'link') setLinkOpen(false);
    } catch (err) {
      setError(err.message);
      if (action === 'link') setLinkOpen(true);
    } finally {
      setBusy('');
      setAsk(null);
    }
  }

  async function openBill() {
    setBusy('label');
    setError('');
    try {
      const file = await fetchAirwayBill(order.storeId, [order.id]);
      setBill({ ...file, title: `Order #${order.orderNumber}${shipment.awb ? ` · ${shipment.awb}` : ''}` });
      if (shipment.provider === 'waslah') {
        const response = await fetch(`/api/orders/courier?storeId=${order.storeId}&orderId=${order.id}`);
        const payload = await response.json().catch(() => ({}));
        if (payload.order) onChange(payload.order);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  const showPickup = shipment.canPickup && (!shipment.pickupRequested || pickupOpen);

  return (
    <section className={`courier-panel ${shipment.provider || 'none'}`}>
      <div className="courier-head">
        <h3>Courier &amp; tracking</h3>
        {shipped ? <span className={`courier-badge ${shipment.provider}`}>{shipment.providerName || 'Courier'}</span> : <span className="courier-badge">Not sent</span>}
      </div>

      {shipment.cancelledAwb ? <p className="courier-note bad-note">Last Waslah shipment was cancelled ({shipment.cancelledAwb}). You can send this order again.</p> : null}

      {shipment.canShip ? (
        <>
          <p className="muted">Send this order to a courier from here.</p>
          <div className="courier-choices">
            {Object.entries(COURIERS).map(([key, item]) => {
              const off = config && !config[key];
              return (
                <button key={key} type="button" className={`courier-choice ${key}`} disabled={Boolean(busy) || off || !config} onClick={() => setShip({ courier: key })}>
                  <b>Send to {item.name}</b>
                  <small>{off ? 'Not set up on this store' : item.detail}</small>
                </button>
              );
            })}
          </div>
          {configError ? <p className="error">{configError}</p> : null}
          {!config && !configError ? <p className="muted">Connecting to couriers…</p> : null}
        </>
      ) : null}

      {!shipped && !shipment.canShip ? (
        <p className="muted">{!editable ? 'This order has not been sent to a courier.' : shipment.hasAddress ? 'This order cannot be sent to a courier in its current status.' : 'Add a shipping address before sending this order to a courier.'}</p>
      ) : null}

      {shipped ? (
        <>
          <div className="courier-facts">
            <div>
              <span>Airway bill number</span>
              <b className="mono">{shipment.awb || 'Pending'}</b>
              {shipment.awb ? <button type="button" className="link-btn" onClick={() => { navigator.clipboard?.writeText(shipment.awb); setNotice('Airway bill number copied.'); }}>Copy</button> : <small>Refresh tracking after scheduling pickup.</small>}
            </div>
            <div>
              <span>Courier status</span>
              <b>{shipment.liveStatus || '—'}</b>
              {shipment.note && shipment.note !== shipment.liveStatus ? <small>{shipment.note}</small> : null}
            </div>
            <div>
              <span>Reference</span>
              <b>{shipment.reference || order.orderNumber || '—'}</b>
              {shipment.createdAt ? <small>Sent {when(shipment.createdAt)}</small> : null}
            </div>
          </div>

          <div className="courier-actions">
            {shipment.labelReady ? <button className="btn tiny" type="button" disabled={Boolean(busy)} onClick={openBill}>{busy === 'label' ? 'Loading airway bill…' : 'View airway bill'}</button> : null}
            {shipment.emxLabelUrl ? <a className="btn tiny" href={shipment.emxLabelUrl} target="_blank" rel="noreferrer">View airway bill</a> : null}
            {editable ? <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => run('refresh')}>{busy === 'refresh' ? 'Refreshing…' : 'Refresh tracking'}</button> : null}
            {shipment.carrierUrl && shipment.provider !== 'nextdrop' ? <a className="btn tiny ghost" href={shipment.carrierUrl} target="_blank" rel="noreferrer">Track on {shipment.provider === 'other' ? 'courier site' : 'EMX'}</a> : null}
            {shipment.trackPageUrl ? <a className="btn tiny ghost" href={shipment.trackPageUrl} target="_blank" rel="noreferrer">Customer tracking page</a> : null}
            {shipment.canPickup && shipment.pickupRequested ? <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => setPickupOpen((value) => !value)}>Change pickup</button> : null}
            {shipment.canReship ? <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => setShip({ courier: 'nextdrop', reship: true })}>Reship with Next Drop</button> : null}
            {shipment.canCancel ? <button className="btn tiny danger" type="button" disabled={Boolean(busy)} onClick={() => setAsk('cancel')}>Cancel shipment</button> : null}
          </div>

          {shipment.provider === 'waslah' && shipment.labelReady ? (
            <p className="courier-note">
              {shipment.labelCount ? 'Airway bill downloaded.' : 'Airway bill not downloaded yet. Opening it marks the label as downloaded, the same as the store dashboard.'}
              {editable && !shipment.labelCount ? <> <button type="button" className="link-btn" disabled={Boolean(busy)} onClick={() => setAsk('printed')}>Mark as printed</button></> : null}
            </p>
          ) : null}

          {shipment.pickup ? <p className="courier-note">Pickup: {[shipment.pickup.date, shipment.pickup.time, shipment.pickup.vehicle === 'van' ? 'truck' : shipment.pickup.vehicle, shipment.pickup.type].filter(Boolean).join(' · ')}</p> : null}

          {showPickup ? (
            <div className="courier-box">
              <h4>Schedule pickup</h4>
              {!shipment.pickupRequested ? <p className="muted">Schedule a pickup to get the EMX airway bill.</p> : null}
              <PickupForm config={config} initial={shipment.pickup} busy={busy === 'pickup'} label={shipment.pickupRequested ? 'Update pickup' : 'Schedule pickup'} onSubmit={(pickup) => run('pickup', { pickup })} />
            </div>
          ) : null}
        </>
      ) : null}

      {notice ? <p className="courier-note good-note">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {shipped ? (
        <div className="courier-box">
          <div className="courier-head">
            <h4>Tracking history</h4>
            {shipment.lastSyncAt ? <small className="muted">Updated {when(shipment.lastSyncAt)}</small> : null}
          </div>
          <Timeline events={shipment.events} />
        </div>
      ) : null}

      {shipment.returnPickup ? (
        <div className="courier-box">
          <h4>Return pickup</h4>
          <p><b className="mono">{shipment.returnPickup.awb || 'Pending'}</b> {shipment.returnPickup.status}</p>
          <div className="courier-actions">
            {shipment.returnPickup.carrierUrl ? <a className="btn tiny ghost" href={shipment.returnPickup.carrierUrl} target="_blank" rel="noreferrer">Track return on EMX</a> : null}
            {shipment.returnPickup.labelUrl ? <a className="btn tiny ghost" href={shipment.returnPickup.labelUrl} target="_blank" rel="noreferrer">Open return label</a> : null}
          </div>
          {shipment.returnPickup.events?.length ? <Timeline events={shipment.returnPickup.events} /> : null}
        </div>
      ) : null}

      {shipment.canShip && config?.waslah ? (
        linkOpen || shipment.unlinked ? (
          <div className="courier-box">
            <h4>Link an existing Waslah shipment</h4>
            <p className="muted">Open the shipment on ship.waslah.ae and paste its 24-character order ID.</p>
            <div className="courier-link">
              <input value={linkId} onChange={(event) => setLinkId(event.target.value)} placeholder="24-character Waslah order ID" aria-label="Waslah order ID" />
              <button className="btn tiny" type="button" disabled={Boolean(busy) || !linkId.trim()} onClick={() => run('link', { waslahOrderId: linkId })}>{busy === 'link' ? 'Linking…' : 'Link shipment'}</button>
            </div>
          </div>
        ) : <button type="button" className="link-btn" onClick={() => setLinkOpen(true)}>Already in Waslah? Link it manually</button>
      ) : null}

      {ship ? (
        <ShipModal
          orders={[order]}
          courier={ship.courier}
          reship={Boolean(ship.reship)}
          onClose={() => setShip(null)}
          onDone={(next, message) => { if (next) onChange(next); setNotice(message || 'Sent.'); setError(''); }}
        />
      ) : null}
      {bill ? <AirwayBillModal bill={bill} onClose={() => setBill(null)} /> : null}
      {ask ? (
        <Modal
          kicker={`Order #${order.orderNumber}`}
          title={ask === 'cancel' ? 'Cancel this Waslah shipment?' : 'Mark airway bill as printed?'}
          onClose={() => setAsk(null)}
          busy={Boolean(busy)}
        >
          <p className="send-note">
            {ask === 'cancel'
              ? 'The shipment is cancelled with Waslah and the customer is notified. The order stays open so you can send it again.'
              : 'This marks the label as downloaded and may move the order to Waiting for Pickup.'}
          </p>
          <div className="send-actions">
            <button className="btn ghost" type="button" disabled={Boolean(busy)} onClick={() => setAsk(null)}>Keep as is</button>
            <button className={`btn ${ask === 'cancel' ? 'danger' : ''}`} type="button" disabled={Boolean(busy)} onClick={() => run(ask)}>{busy ? 'Working…' : ask === 'cancel' ? 'Cancel shipment' : 'Mark as printed'}</button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
