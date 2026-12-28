import { STORES } from '@/lib/stores';

const TERMINAL = new Set(['DELIVERED', 'RTO', 'RETURN', 'RETURNED', 'CANCELLED']);
const BLOCKED = new Set(['CANCELLED', 'CANCELED', 'REFUNDED', 'TRASH', 'DELETED', 'AWAITING_PAYMENT', 'PAYMENT_FAILED']);

function text(value) {
  return String(value ?? '').trim();
}

export function emxTrackingUrl(awb) {
  const value = text(awb);
  return value ? `https://www.emx.ae/all-services/track-a-package?trackingnumber=${encodeURIComponent(value)}` : '';
}

function isEmxAwb(value) {
  const awb = text(value);
  if (/^1000\d{9,12}$/.test(awb)) return true;
  return /^\d{10,16}$/.test(awb) && !/^62\d+$/.test(awb);
}

export function nextDropAwb(order) {
  const saved = text(order?.nextdrop?.awbNumber);
  if (saved) return saved;
  const tracking = text(order?.trackingId);
  if (/^next\s*drop$/i.test(text(order?.courier)) && tracking) return tracking;
  if (/^ND\d+/i.test(tracking)) return tracking;
  return '';
}

export function waslahAwb(order) {
  const waslah = order?.waslah || {};
  if (waslah.cancelledAt && !text(waslah.orderId)) return '';
  for (const candidate of [waslah.emxTrackingNumber, waslah.trackingNumber, order?.trackingId]) {
    if (isEmxAwb(candidate)) return text(candidate);
  }
  return '';
}

function eventTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const raw = text(value);
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-]\d{2}:?\d{2}|Z)?$/);
  const parsed = new Date(match ? `${match[1]}T${match[2]}${match[3] || '+04:00'}` : raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString();
}

function events(list) {
  const rows = (Array.isArray(list) ? list : []).map((event, index) => ({
    index,
    status: text(event?.status || event?.subtag || event?.title),
    time: eventTime(event?.time || event?.createdAt || event?.timestamp),
    location: text(event?.location || event?.locationName),
    remarks: text(event?.remarks || event?.description || event?.message).replace(/^-$/, ''),
    deliveredTo: text(event?.deliveredTo),
    by: text(event?.employeeName || event?.doneBy),
  }));
  rows.sort((a, b) => {
    const left = Date.parse(a.time || '');
    const right = Date.parse(b.time || '');
    if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return right - left;
    return a.index - b.index;
  });
  const seen = new Set();
  return rows.map(({ index, ...row }) => row).filter((row) => {
    const key = [row.status, row.time, row.location, row.remarks].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function labelCount(waslah) {
  const counted = Number(waslah?.labelDownloadCount);
  if (Number.isFinite(counted) && counted > 0) return Math.floor(counted);
  if (waslah?.labelPrintedAt) return 1;
  if (/store1920-images|\/uploads\/emx-carrier-/i.test(text(waslah?.labelUrl))) return 1;
  return 0;
}

function trackPage(storeId, awb, orderNumber) {
  const base = `${STORES[storeId].siteUrl}/track-order`;
  if (awb) return `${base}?awb=${encodeURIComponent(awb)}&auto=1`;
  if (orderNumber) return `${base}?order=${encodeURIComponent(orderNumber)}&auto=1`;
  return base;
}

export function shipmentSummary(storeId, order, { full = false } = {}) {
  const waslah = order?.waslah || {};
  const nextdrop = order?.nextdrop || {};
  const emx = order?.emx || {};
  const status = text(order?.status).toUpperCase();
  const ndAwb = nextDropAwb(order);
  const hasNextDrop = Boolean(ndAwb || nextdrop.processed);
  const emxDirect = !text(waslah.orderId) && Boolean(text(emx.awbNumber) || emx.processed);
  const wAwb = hasNextDrop || emxDirect ? '' : waslahAwb(order);
  const hasWaslah = !hasNextDrop && !emxDirect && Boolean(text(waslah.orderId) || wAwb);
  const hasEmx = !hasNextDrop && emxDirect;
  const hasAddress = Boolean(text(order?.shippingAddress?.street) || text(order?.shippingAddress?.city));

  let provider = '';
  if (hasNextDrop) provider = 'nextdrop';
  else if (hasWaslah) provider = 'waslah';
  else if (hasEmx) provider = 'emx';
  else if (text(order?.trackingId)) provider = 'other';

  const awb = provider === 'nextdrop' ? ndAwb
    : provider === 'waslah' ? wAwb
      : provider === 'emx' ? text(emx.awbNumber || order.trackingId)
        : provider === 'other' ? text(order.trackingId) : '';

  const courierStatus = text(waslah.appStatus || waslah.carrierStatus).toUpperCase();
  const terminal = TERMINAL.has(courierStatus || status);
  const liveStatus = provider === 'nextdrop' ? text(nextdrop.currentStatus || nextdrop.appStatus)
    : provider === 'waslah' ? text(waslah.lastSubtagMessage || waslah.currentStatus || waslah.appStatus || waslah.carrierStatus)
      : provider === 'emx' ? text(emx.currentStatus || emx.appStatus) : '';

  const summary = {
    provider,
    providerName: { nextdrop: 'Next Drop', waslah: 'Waslah · EMX', emx: 'EMX Direct' }[provider] || text(order?.courier),
    awb,
    liveStatus,
    note: provider === 'nextdrop' ? text(nextdrop.statusDetails || nextdrop.lastRemarks) : '',
    canShip: !hasNextDrop && !hasWaslah && !hasEmx && hasAddress && !BLOCKED.has(status) && !TERMINAL.has(status),
    hasAddress,
    labelReady: provider === 'nextdrop' ? Boolean(ndAwb) : provider === 'waslah' ? Boolean(text(waslah.orderId)) : false,
    labelCount: provider === 'waslah' ? labelCount(waslah) : 0,
    canPickup: provider === 'waslah' && Boolean(text(waslah.orderId)) && !terminal,
    pickupRequested: Boolean(waslah.pickupRequestedAt),
    terminal,
  };
  if (!full) return summary;

  const source = provider === 'nextdrop' ? nextdrop : provider === 'waslah' ? waslah : provider === 'emx' ? emx : {};
  const returnShipment = order?.waslahReturn || {};
  const returnAwb = text(returnShipment.trackingNumber);
  return {
    ...summary,
    courier: text(order?.courier),
    reference: text(source.reference || order?.shortOrderNumber),
    createdAt: source.processedAt || null,
    lastSyncAt: source.lastStatusSyncAt || null,
    lastLocation: text(source.lastLocation),
    events: events(source.events),
    trackPageUrl: trackPage(storeId, awb, order?.shortOrderNumber),
    carrierUrl: provider === 'waslah' || provider === 'emx' ? emxTrackingUrl(awb) : text(order?.trackingUrl),
    emxLabelUrl: provider === 'emx' ? text(emx.labelUrl) : '',
    pickup: waslah.pickupDate ? {
      date: text(waslah.pickupDate),
      time: text(waslah.pickupTime),
      vehicle: text(waslah.pickupVehicle),
      type: text(waslah.pickupType),
    } : null,
    canCancel: provider === 'waslah' && Boolean(text(waslah.orderId)),
    canReship: provider === 'nextdrop' && hasAddress && !BLOCKED.has(status),
    cancelledAwb: waslah.cancelledAt && !text(waslah.orderId) ? text(waslah.cancelledTrackingNumber) || 'previous shipment' : '',
    unlinked: Boolean(waslah.unlinkedInWaslah) && !hasWaslah,
    returnPickup: text(returnShipment.orderId) ? {
      awb: returnAwb,
      status: text(returnShipment.currentStatus || returnShipment.appStatus),
      carrierUrl: emxTrackingUrl(returnAwb),
      labelUrl: text(returnShipment.labelUrl),
      events: events(returnShipment.events),
    } : null,
  };
}

const NEXTDROP_MATCH = [
  { 'nextdrop.awbNumber': { $exists: true, $nin: [null, ''] } },
  { 'nextdrop.processed': true },
  { courier: { $regex: '^next\\s*drop$', $options: 'i' } },
  { trackingId: { $regex: '^ND\\d+', $options: 'i' } },
];

const WASLAH_MATCH = [
  { 'waslah.orderId': { $exists: true, $nin: [null, ''] } },
  { 'waslah.processed': true },
  { courier: { $regex: '^waslah$', $options: 'i' } },
];

export function courierFilter(value) {
  const key = text(value).toLowerCase();
  if (key === 'nextdrop') return { $or: NEXTDROP_MATCH };
  if (key === 'waslah') return { $and: [{ $or: WASLAH_MATCH }, { $nor: NEXTDROP_MATCH }] };
  if (key === 'none') {
    return {
      $nor: [...NEXTDROP_MATCH, ...WASLAH_MATCH, { 'emx.awbNumber': { $exists: true, $nin: [null, ''] } }],
      trackingId: { $in: [null, ''] },
    };
  }
  return null;
}
