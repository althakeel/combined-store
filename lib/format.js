export function money(value) {
  const n = Number(value || 0);
  return `AED ${n.toFixed(2)}`;
}

export function when(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export function statusClass(status) {
  const value = String(status || '').toUpperCase();
  if (['DELIVERED', 'SHIPPED'].includes(value)) return 'ok';
  if (['CANCELLED', 'PAYMENT_FAILED', 'REFUNDED', 'RTO', 'UNDELIVERED'].includes(value)) return 'bad';
  if (['AWAITING_PAYMENT', 'ORDER_PLACED', 'PROCESSING', 'PICKUP_REQUESTED'].includes(value)) return 'warn';
  return 'info';
}
