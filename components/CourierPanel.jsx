'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import DropDown from '@/components/DropDown';
import { money, when } from '@/lib/format';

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

export function AirwayBillModal({ bill, onClose }) {
  const close = () => {
    onClose();
    setTimeout(() => URL.revokeObjectURL(bill.url), 1000);
  };
  return (
    <Modal title="Airway bill" kicker={bill.title} onClose={close} wide>
      <iframe className="awb-frame" src={bill.url} title="Airway bill" />
      <div className="send-actions">
        <button className="btn ghost" type="button" onClick={close}>Close</button>
        <a className="btn ghost" href={bill.url} target="_blank" rel="noreferrer">Open in new tab</a>
        <a className="btn" href={bill.url} download={bill.name}>Download PDF</a>
      </div>
    </Modal>
  );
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

  async function send() {
    setBusy(true);
    setError('');
    const failed = [];
    let sent = 0;
    for (const [index, order] of orders.entries()) {
      setProgress(`Sending ${index + 1} of ${orders.length}…`);
      try {
        const payload = await courierAction(order, { action: 'ship', courier, reship, confirm: true });
        sent += 1;
        onDone(payload.order, payload.message);
      } catch (err) {
        failed.push(`#${order.orderNumber}: ${err.message}`);
      }
    }
    setBusy(false);
    setProgress('');
    if (!failed.length) {
      onClose();
      return;
    }
    setFailures(failed);
    if (!single) {
      setFinished(true);
      setError(`${sent} sent, ${failed.length} failed.`);
    }
  }

  const blocked = !courier || busy || checking || finished || (single && (!preview || preview.issues?.length));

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
  const { config } = useCourierConfig(orders[0].storeId);
  async function submit(pickup) {
    setBusy(true);
    const failed = [];
    for (const order of orders) {
      try {
        const payload = await courierAction(order, { action: 'pickup', pickup, confirm: true });
        onDone(payload.order, payload.message);
      } catch (err) {
        failed.push(`#${order.orderNumber}: ${err.message}`);
      }
    }
    setBusy(false);
    if (failed.length) setErrors(failed);
    else onClose();
  }
  return (
    <Modal kicker="Waslah · EMX" title={`Schedule pickup for ${orders.length} order${orders.length === 1 ? '' : 's'}`} onClose={onClose} busy={busy}>
      <PickupForm config={config} busy={busy} onSubmit={submit} />
      {errors.map((item) => <p className="error" key={item}>{item}</p>)}
      <div className="send-actions"><button className="btn ghost" type="button" disabled={busy} onClick={onClose}>Close</button></div>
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
  const shipment = order.shipment || {};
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
        <p className="muted">{shipment.hasAddress ? 'This order cannot be sent to a courier in its current status.' : 'Add a shipping address before sending this order to a courier.'}</p>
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
            <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => run('refresh')}>{busy === 'refresh' ? 'Refreshing…' : 'Refresh tracking'}</button>
            {shipment.carrierUrl && shipment.provider !== 'nextdrop' ? <a className="btn tiny ghost" href={shipment.carrierUrl} target="_blank" rel="noreferrer">Track on {shipment.provider === 'other' ? 'courier site' : 'EMX'}</a> : null}
            {shipment.trackPageUrl ? <a className="btn tiny ghost" href={shipment.trackPageUrl} target="_blank" rel="noreferrer">Customer tracking page</a> : null}
            {shipment.canPickup && shipment.pickupRequested ? <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => setPickupOpen((value) => !value)}>Change pickup</button> : null}
            {shipment.canReship ? <button className="btn tiny ghost" type="button" disabled={Boolean(busy)} onClick={() => setShip({ courier: 'nextdrop', reship: true })}>Reship with Next Drop</button> : null}
            {shipment.canCancel ? <button className="btn tiny danger" type="button" disabled={Boolean(busy)} onClick={() => setAsk('cancel')}>Cancel shipment</button> : null}
          </div>

          {shipment.provider === 'waslah' && shipment.labelReady ? (
            <p className="courier-note">
              {shipment.labelCount ? 'Airway bill downloaded.' : 'Airway bill not downloaded yet. Opening it marks the label as downloaded, the same as the store dashboard.'}
              {!shipment.labelCount ? <> <button type="button" className="link-btn" disabled={Boolean(busy)} onClick={() => setAsk('printed')}>Mark as printed</button></> : null}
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
