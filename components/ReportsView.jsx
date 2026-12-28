'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import FilterChips from '@/components/FilterChips';
import DropDown from '@/components/DropDown';
import { statusClass, when } from '@/lib/format';
import { fromDubaiInput } from '@/lib/manifestRange';
import { REPORT_PRESETS, reportPresetRange } from '@/lib/reportRange';

const TABS = [
  { type: 'sales', href: '/reports', label: 'Sales & profit', title: 'Reports', subtitle: 'Revenue, costs, and profit across Store1920 and Hamody.' },
  { type: 'orders', href: '/reports/orders', label: 'Orders report', title: 'Orders report', subtitle: 'Order outcomes by day, payment method, and delivery location.' },
  { type: 'products', href: '/reports/products', label: 'Product sales', title: 'Product sales', subtitle: 'Best-selling products by SKU across both stores.' },
];
const STORES = [
  { value: 'all', label: 'All stores' },
  { value: 'store1920', label: 'Store1920' },
  { value: 'hamody', label: 'Hamody' },
];
const OUTCOMES = [
  { key: 'success', label: 'Success', tone: 'ok' },
  { key: 'failed', label: 'Failed', tone: 'bad' },
  { key: 'pending', label: 'Pending', tone: 'warn' },
  { key: 'cancelled', label: 'Cancelled', tone: 'info' },
];

const aed = (value) => `AED ${Number(value || 0).toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (value) => `${Number(value || 0).toFixed(1)}%`;

function Stat({ tone, label, value, note }) {
  return (
    <div className={`stat ${tone}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function Section({ title, action, children }) {
  return (
    <section className="report-section">
      <div className="report-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Table({ head, children, empty, scroll }) {
  return (
    <div className={`table-wrap report-table${scroll ? ' report-scroll' : ''}`}>
      {empty ? <div className="loading">{empty}</div> : (
        <table>
          <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{children}</tbody>
        </table>
      )}
    </div>
  );
}

function Profit({ value }) {
  return <span className={value < 0 ? 'bad' : value > 0 ? 'good' : ''}>{aed(value)}</span>;
}

function Store({ row }) {
  return <span className={`pill ${row.storeId}`}>{row.storeName}</span>;
}

function Chart({ points, series }) {
  const max = Math.max(1, ...points.map((p) => series.reduce((s, x) => s + Math.max(0, p[x.key] || 0), 0)));
  if (!points.length) return null;
  const step = Math.ceil(points.length / 8);
  return (
    <div className="panel report-chart">
      <div className="report-legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
      </div>
      <div className="report-bars">
        {points.map((p, i) => {
          const total = series.reduce((s, x) => s + Math.max(0, p[x.key] || 0), 0);
          return (
            <div className="report-bar" key={p.key} title={`${p.label}: ${series.map((s) => `${s.label} ${s.format ? s.format(p[s.key]) : p[s.key]}`).join(', ')}`}>
              <div className="report-bar-fill" style={{ height: `${(total / max) * 100}%` }}>
                {series.map((s) => (p[s.key] > 0 ? <i key={s.key} style={{ flexGrow: p[s.key], background: s.color }} /> : null))}
              </div>
              {i % step === 0 ? <small>{p.short || p.label}</small> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Sales({ data }) {
  const [grain, setGrain] = useState('day');
  const t = data.totals;
  const periods = data.periods[grain];
  return (
    <>
      <div className="stats report-stats">
        <Stat tone="blue" label="Net revenue" value={aed(t.revenue)} note={t.refunds ? `${aed(t.gross)} gross · ${aed(t.refunds)} refunded` : `${t.orders} orders`} />
        <Stat tone="orange" label="Total costs" value={aed(t.costs)} note={`Products ${aed(t.productCost)} · Delivery ${aed(t.delivery)}`} />
        <Stat tone="teal" label="Profit" value={aed(t.profit)} note={`${pct(t.margin)} margin`} />
        <Stat tone="violet" label="Average order" value={aed(t.average)} note={`${t.orders} included · ${t.failed} failed`} />
      </div>
      {t.missingCost ? (
        <p className="report-warn">{`${t.missingCost} order${t.missingCost === 1 ? ' has' : 's have'} products without a cost, so profit may be overstated.`} <Link href="/product-cost">Set product costs</Link></p>
      ) : null}

      {data.stores.length > 1 ? (
        <Section title="By store">
          <Table head={['Store', 'Orders', 'Failed', 'Net revenue', 'Product cost', 'Delivery', 'Marketing', 'Profit', 'Margin']}>
            {data.stores.map((s) => (
              <tr key={s.storeId}>
                <td><Store row={s} /></td><td>{s.orders}</td><td>{s.failed}</td><td>{aed(s.revenue)}</td>
                <td>{aed(s.productCost)}</td><td>{aed(s.delivery)}</td><td>{aed(s.marketing)}</td>
                <td><Profit value={s.profit} /></td><td>{pct(s.margin)}</td>
              </tr>
            ))}
          </Table>
        </Section>
      ) : null}

      <div className="grid-2 report-grid">
        <Section title="Payments">
          <Table head={['Payment', 'Orders', 'Order value', 'Revenue']}>
            {data.payments.map((p) => <tr key={p.id}><td>{p.label}</td><td>{p.orders}</td><td>{aed(p.gross)}</td><td>{aed(p.revenue)}</td></tr>)}
          </Table>
          {data.methods.length ? (
            <div className="report-gap">
              <Table head={['Payment method', 'Orders', 'Revenue']}>
                {data.methods.map((m) => <tr key={m.method}><td>{m.method}</td><td>{m.orders}</td><td>{aed(m.revenue)}</td></tr>)}
              </Table>
            </div>
          ) : null}
        </Section>
        <Section title="Costs">
          <Table head={['Cost', 'Amount', 'Share of revenue']}>
            {[['Product cost', t.productCost], ['Delivery cost', t.delivery], ['Marketing cost', t.marketing], ...data.marketing.map((m) => [`Marketing · ${m.platform}`, m.amount, true])].map(([label, value, sub]) => (
              <tr key={label} className={sub ? 'report-sub' : ''}><td>{label}</td><td>{aed(value)}</td><td>{pct(t.revenue ? (value / t.revenue) * 100 : 0)}</td></tr>
            ))}
          </Table>
        </Section>
      </div>

      <Section
        title="Breakdown"
        action={<FilterChips value={grain} onChange={setGrain} options={[{ value: 'day', label: 'Daily' }, { value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }]} />}
      >
        <Chart
          points={[...periods].reverse().map((p) => ({ ...p, short: grain === 'week' ? p.label.split(' – ')[0] : p.label }))}
          series={[{ key: 'revenue', label: 'Net revenue', color: '#2563eb', format: aed }]}
        />
        <Table scroll head={['Period', 'Orders', 'Failed', 'Net revenue', 'Costs', 'Profit', 'Margin']} empty={periods.length ? '' : 'No sales in this range.'}>
          {periods.map((p) => (
            <tr key={p.key}>
              <td>{p.label}</td><td>{p.orders}</td><td>{p.failed}</td><td>{aed(p.revenue)}</td>
              <td>{aed(p.costs)}</td><td><Profit value={p.profit} /></td><td>{pct(p.margin)}</td>
            </tr>
          ))}
        </Table>
      </Section>
    </>
  );
}

function Orders({ data }) {
  const t = data.totals;
  const days = data.dailyRows;
  return (
    <>
      <div className="stats stats-5 report-stats">
        <Stat tone="blue" label="Total orders" value={t.total} note={`${aed(t.amount)} order value`} />
        <Stat tone="teal" label="Success" value={t.success} note={pct(t.total ? (t.success / t.total) * 100 : 0)} />
        <Stat tone="pink" label="Failed" value={t.failed} note={pct(t.total ? (t.failed / t.total) * 100 : 0)} />
        <Stat tone="orange" label="Pending" value={t.pending} note={`${t.cancelled} cancelled`} />
        <Stat tone="violet" label="COD orders" value={t.cod} note={pct(t.total ? (t.cod / t.total) * 100 : 0)} />
      </div>

      {data.stores.length > 1 ? (
        <Section title="By store">
          <Table head={['Store', 'Total', 'Success', 'Failed', 'Pending', 'Cancelled', 'COD']}>
            {data.stores.map((s) => (
              <tr key={s.storeId}><td><Store row={s} /></td><td>{s.total}</td><td>{s.success}</td><td>{s.failed}</td><td>{s.pending}</td><td>{s.cancelled}</td><td>{s.cod}</td></tr>
            ))}
          </Table>
        </Section>
      ) : null}

      <Section title="Daily order outcomes" action={<span className="muted">Business day runs 10:00 to 10:00 Dubai time</span>}>
        <Chart
          points={days.map((d) => ({ ...d, key: d.date, label: d.date, short: d.date.slice(5) }))}
          series={[
            { key: 'success', label: 'Success', color: '#16a34a' },
            { key: 'failed', label: 'Failed', color: '#dc2626' },
            { key: 'pending', label: 'Pending', color: '#d97706' },
            { key: 'cancelled', label: 'Cancelled', color: '#64748b' },
          ]}
        />
        <Table scroll head={['Business day', 'Total', 'Success', 'Failed', 'Pending', 'Cancelled', 'COD']}>
          {[...days].reverse().map((d) => (
            <tr key={d.date}><td>{d.date}</td><td>{d.total}</td><td>{d.success}</td><td>{d.failed}</td><td>{d.pending}</td><td>{d.cancelled}</td><td>{d.cod}</td></tr>
          ))}
        </Table>
      </Section>

      <div className="grid-2 report-grid">
        <Section title="By status">
          <Table head={['Status', 'Orders', 'Order value']} empty={data.statuses.length ? '' : 'No orders.'}>
            {data.statuses.map((s) => <tr key={s.label}><td>{s.label}</td><td>{s.count}</td><td>{aed(s.amount)}</td></tr>)}
          </Table>
        </Section>
        <Section title="By payment method">
          <Table head={['Payment method', 'Orders', 'Order value']} empty={data.methods.length ? '' : 'No orders.'}>
            {data.methods.map((s) => <tr key={s.label}><td>{s.label}</td><td>{s.count}</td><td>{aed(s.amount)}</td></tr>)}
          </Table>
        </Section>
      </div>

      <Section title="Delivery locations" action={data.locationCount > data.locations.length ? <span className="muted">Top {data.locations.length} of {data.locationCount}. The Excel file has all of them.</span> : null}>
        <Table scroll head={['Location', 'Total', 'Success', 'Failed', 'Pending', 'Cancelled', 'COD']} empty={data.locations.length ? '' : 'No orders.'}>
          {data.locations.map((l) => (
            <tr key={l.location}><td>{l.location}</td><td>{l.total}</td><td>{l.success}</td><td>{l.failed}</td><td>{l.pending}</td><td>{l.cancelled}</td><td>{l.cod}</td></tr>
          ))}
        </Table>
      </Section>
    </>
  );
}

function Products({ data }) {
  const t = data.totals;
  return (
    <div className="stats report-stats">
      <Stat tone="blue" label="Products sold" value={t.products} />
      <Stat tone="violet" label="Units sold" value={t.units} />
      <Stat tone="orange" label="Product sales" value={aed(t.revenue)} />
      <Stat tone="teal" label="Gross profit" value={aed(t.profit)} note="Before delivery and marketing" />
    </div>
  );
}

function Rows({ type, data }) {
  const rows = data.rows;
  if (type === 'products') {
    return (
      <Table head={['Product', 'SKU', 'Units', 'Store1920', 'Hamody', 'Orders', 'Sales', 'Product cost', 'Gross profit']} empty={rows.length ? '' : 'No product sales found.'}>
        {rows.map((r) => (
          <tr key={r.key}>
            <td className="report-name">{r.name}</td><td>{r.sku || '—'}</td><td>{r.units}</td><td>{r.store1920}</td><td>{r.hamody}</td>
            <td>{r.orders}</td><td>{aed(r.revenue)}</td>
            <td>{aed(r.cost)}{r.missingCost ? <><br /><span className="status warn">Cost missing</span></> : null}</td>
            <td><Profit value={r.profit} /></td>
          </tr>
        ))}
      </Table>
    );
  }
  if (type === 'orders') {
    return (
      <Table head={['Store', 'Order', 'Date', 'Customer', 'Location', 'Payment', 'Result', 'Status', 'Units', 'Total']} empty={rows.length ? '' : 'No orders found.'}>
        {rows.map((r) => (
          <tr key={r.key}>
            <td><Store row={r} /></td><td>#{r.orderNumber || '—'}</td><td>{when(r.createdAt)}</td><td>{r.customer || '—'}</td>
            <td className="report-name">{r.location}</td><td>{r.method}</td>
            <td><span className={`status ${OUTCOMES.find((o) => o.label === r.outcome)?.tone || 'info'}`}>{r.outcome}</span></td>
            <td><span className={`status ${statusClass(r.status)}`}>{r.statusLabel}</span></td>
            <td>{r.units}</td><td>{aed(r.gross)}</td>
          </tr>
        ))}
      </Table>
    );
  }
  return (
    <Table head={['Store', 'Order', 'Date', 'Payment', 'Net revenue', 'Product cost', 'Delivery', 'Profit']} empty={rows.length ? '' : 'No orders found.'}>
      {rows.map((r) => (
        <tr key={r.key} className={r.counted ? '' : 'report-sub'}>
          <td><Store row={r} /></td><td>#{r.orderNumber || '—'}<br /><span className="muted">{r.customer}</span></td><td>{when(r.createdAt)}</td>
          <td>{r.method}<br /><span className={`status ${r.counted ? (r.bucket === 'cod' ? 'warn' : 'ok') : 'bad'}`}>{r.bucket === 'cod' ? 'COD' : r.counted ? 'Payment success' : 'Failed'}</span></td>
          <td>{aed(r.revenue)}{r.refund ? <><br /><span className="muted">{aed(r.refund)} refunded</span></> : null}</td>
          <td>{aed(r.productCost)}{r.missingCost ? <><br /><span className="status warn">Cost missing</span></> : null}</td>
          <td>{aed(r.delivery)}</td><td><Profit value={r.profit} /></td>
        </tr>
      ))}
    </Table>
  );
}

export default function ReportsView({ type }) {
  const tab = TABS.find((t) => t.type === type);
  const [preset, setPreset] = useState('month');
  const [range, setRange] = useState(() => reportPresetRange('month'));
  const [store, setStore] = useState('all');
  const [outcome, setOutcome] = useState('');
  const [method, setMethod] = useState('');
  const [sort, setSort] = useState('revenue');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const force = useRef(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('report-filters') || 'null');
      if (saved?.range) {
        setPreset(saved.preset);
        setRange(saved.preset === 'custom' ? saved.range : reportPresetRange(saved.preset));
        setStore(saved.store || 'all');
      }
    } catch {
      // Start from the default range.
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (ready) sessionStorage.setItem('report-filters', JSON.stringify({ preset, range, store }));
  }, [ready, preset, range, store]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const base = { type, store, from: range.from, to: range.to, ...(type === 'orders' ? { outcome, method } : {}) };
  const baseKey = JSON.stringify(base);

  useEffect(() => {
    if (!ready) return undefined;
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
      const params = new URLSearchParams({ ...JSON.parse(baseKey), page: String(page), q: search, sort });
      if (force.current) {
        params.set('refresh', '1');
        force.current = false;
      }
      try {
        const response = await fetch(`/api/reports?${params}`);
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (ignore) return;
        if (!response.ok) throw new Error(payload.error || 'Could not load the report');
        setData({ ...payload, query: JSON.parse(baseKey) });
      } catch (err) {
        if (!ignore) {
          setError(err.message);
          setData(null);
        }
      } finally {
        if (!ignore) setLoading(false);
      }
    }, 200);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [ready, baseKey, range, page, search, sort, reload]);

  const change = (setter) => (value) => {
    setter(value);
    setPage(1);
  };

  function choosePreset(value) {
    if (value === 'custom') return;
    setPreset(value);
    setRange(reportPresetRange(value));
    setPage(1);
  }

  function editRange(key, value) {
    setPreset('custom');
    setRange((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  async function download() {
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(`/api/reports?${new URLSearchParams({ ...data.query, format: 'xlsx' })}`);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Could not create the Excel file');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'report.xlsx';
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

  const methods = data?.methodOptions || [];

  return (
    <Shell title={tab.title} subtitle={tab.subtitle}>
      <nav className="report-tabs" aria-label="Reports">
        {TABS.map((t) => <Link key={t.type} href={t.href} className={t.type === type ? 'active' : ''}>{t.label}</Link>)}
      </nav>

      <div className="manifest-filters">
        <div className="order-filter-group manifest-wide">
          <span>Period</span>
          <FilterChips value={preset} onChange={choosePreset} options={[...REPORT_PRESETS, ...(preset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : [])]} />
        </div>
        <label>From<input type="datetime-local" value={range.from} onChange={(e) => editRange('from', e.target.value)} /></label>
        <label>To<input type="datetime-local" value={range.to} onChange={(e) => editRange('to', e.target.value)} /></label>
        <div className="order-filter-group"><span>Store</span><FilterChips value={store} onChange={change(setStore)} options={STORES} /></div>
        {type === 'orders' ? (
          <>
            <div className="order-filter-group report-select">
              <span>Result</span>
              <DropDown ariaLabel="Order result" value={outcome} onChange={change(setOutcome)} options={[{ value: '', label: 'All results' }, ...OUTCOMES.map((o) => ({ value: o.label, label: o.label }))]} />
            </div>
            <div className="order-filter-group report-select">
              <span>Payment method</span>
              <DropDown ariaLabel="Payment method" value={method} onChange={change(setMethod)} options={[{ value: '', label: 'All methods' }, ...methods, ...(method && !methods.some((m) => m.value === method) ? [{ value: method, label: method }] : [])]} />
            </div>
          </>
        ) : null}
      </div>

      <div className="bulk-bar courier-bulk">
        <button className="btn" type="button" disabled={!data || loading || downloading || JSON.stringify(data.query) !== baseKey} onClick={download}>{downloading ? 'Preparing Excel…' : 'Download Excel'}</button>
        <button className="btn ghost" type="button" disabled={loading} onClick={() => { force.current = true; setReload((v) => v + 1); }}>Refresh</button>
        {data ? <span>{when(data.from)} – {when(data.to)} · Dubai time</span> : null}
      </div>

      {error ? <p className="error">{error}</p> : null}
      {(data?.errors || []).map((item) => <p className="error" key={item.storeId}>{item.storeId}: {item.error}</p>)}
      {loading ? <div className={`loading ${data ? 'slim' : ''}`}>Loading report…</div> : null}

      {data ? (
        <div className={loading ? 'report-body busy' : 'report-body'}>
          {type === 'sales' ? <Sales data={data} /> : type === 'orders' ? <Orders data={data} /> : <Products data={data} />}
          <Section
            title={type === 'sales' ? 'Order profit' : type === 'orders' ? 'Orders' : 'Products'}
            action={(
              <div className="report-tools">
                <input aria-label="Search report" value={q} onChange={(e) => setQ(e.target.value)} placeholder={type === 'products' ? 'Search product or SKU' : 'Search order or customer'} />
                {type === 'products' ? (
                  <div className="report-select">
                    <DropDown ariaLabel="Sort products" value={sort} onChange={change(setSort)} options={[{ value: 'revenue', label: 'Top sales' }, { value: 'units', label: 'Most units' }, { value: 'orders', label: 'Most orders' }, { value: 'profit', label: 'Top profit' }]} />
                  </div>
                ) : null}
              </div>
            )}
          >
            <Rows type={type} data={data} />
            <div className="pager">
              <button className="btn" type="button" disabled={data.page <= 1 || loading} onClick={() => setPage(data.page - 1)}>Previous</button>
              <span>Page {data.page} of {data.totalPages} · {data.total} {type === 'products' ? 'products' : 'orders'}</span>
              <button className="btn" type="button" disabled={data.page >= data.totalPages || loading} onClick={() => setPage(data.page + 1)}>Next</button>
            </div>
          </Section>
        </div>
      ) : null}
    </Shell>
  );
}
