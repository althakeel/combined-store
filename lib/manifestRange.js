const DUBAI_OFFSET = 4 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const MANIFEST_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'business', label: 'Today from 10:00' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '4h', label: 'Last 4 hours' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
];

export const ORDER_TIME_PRESETS = [
  { value: 'all', label: 'Any time' },
  { value: '1h', label: 'Last hour' },
  { value: '4h', label: 'Last 4 hours' },
  { value: 'today', label: 'Today' },
  { value: 'business', label: 'Today from 10:00' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom' },
];

/** Groups orders sent close together, newest batch first. */
export function manifestBatches(orders, gapMinutes = 15) {
  const sorted = [...orders].sort((a, b) => new Date(a.sentAt) - new Date(b.sentAt));
  const batches = [];
  for (const order of sorted) {
    const time = new Date(order.sentAt).getTime();
    const last = batches[batches.length - 1];
    if (last && time - last.end <= gapMinutes * 60000) {
      last.orders.push(order);
      last.end = time;
    } else {
      batches.push({ start: time, end: time, orders: [order] });
    }
  }
  return batches.reverse().map((batch) => ({
    id: String(batch.start),
    from: new Date(batch.start).toISOString(),
    to: new Date(batch.end).toISOString(),
    orders: batch.orders,
  }));
}

/** Dubai wall clock as YYYY-MM-DDTHH:mm. */
export function dubaiInput(date) {
  return new Date(new Date(date).getTime() + DUBAI_OFFSET).toISOString().slice(0, 16);
}

export function fromDubaiInput(value) {
  const text = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text)) return null;
  const date = new Date(`${text}:00+04:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function presetRange(preset, now = new Date()) {
  const midnight = fromDubaiInput(`${dubaiInput(now).slice(0, 10)}T00:00`).getTime();
  const current = Math.ceil((now.getTime() + 1) / 60000) * 60000;
  let start;
  let end;
  if (preset === 'business') {
    start = midnight + 10 * HOUR;
    if (now.getTime() < start) start -= DAY;
    end = start + DAY;
  } else if (preset === 'yesterday') {
    start = midnight - DAY;
    end = midnight;
  } else if (preset === '1h') {
    start = current - HOUR;
    end = current;
  } else if (preset === '30d') {
    start = midnight - 29 * DAY;
    end = midnight + DAY;
  } else if (preset === '4h') {
    start = current - 4 * HOUR;
    end = current;
  } else if (preset === '24h') {
    start = current - DAY;
    end = current;
  } else if (preset === '7d') {
    start = midnight - 6 * DAY;
    end = midnight + DAY;
  } else {
    start = midnight;
    end = midnight + DAY;
  }
  return { from: dubaiInput(start), to: dubaiInput(end) };
}
