'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Shell from '@/components/Shell';
import LoadProgress, { useLoadProgress } from '@/components/LoadProgress';
import { money, statusClass, when } from '@/lib/format';

const STORES = [
  { id: 'store1920', name: 'Store1920', color: '#1e3a8a' },
  { id: 'hamody', name: 'Hamody', color: '#0f9d8a' },
];
const RANGES = [7, 14, 30];

const count = (value) => Number(value || 0).toLocaleString('en-US');
const aed = (value) => `AED ${Math.round(Number(value || 0)).toLocaleString('en-US')}`;
const dayLabel = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

function change(now, before) {
  if (!before) return null;
  return ((now - before) / before) * 100;
}

function Delta({ value }) {
  if (value == null || !Number.isFinite(value)) return <span className="dash-delta">—</span>;
  const up = value >= 0;
  return <span className={`dash-delta ${up ? 'up' : 'down'}`}>{up ? '▲' : '▼'} {Math.abs(value).toFixed(Math.abs(value) >= 100 ? 0 : 1)}%</span>;
}

function smooth(points) {
  if (!points.length) return '';
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const mid = (x0 + x1) / 2;
    d += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
  }
  return d;
}

function Spark({ id, values, color }) {
  if (!values.length) return <div className="dash-spark" />;
  const max = Math.max(1, ...values);
  const W = 120;
  const H = 36;
  const coords = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * W, H - 2 - (v / max) * (H - 4)]);
  const path = smooth(coords);
  return (
    <svg className="dash-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L${W},${H} L0,${H} Z`} fill={`url(#spark-${id})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Chart({ points, lines, metric }) {
  const [hover, setHover] = useState(null);
  const W = 900;
  const H = 340;
  const pad = { l: 48, r: 12, t: 12, b: 28 };
  const max = Math.max(1, ...lines.flatMap((line) => line.values));
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw) || raw;
  const nice = metric === 'orders' ? Math.max(1, Math.ceil(step)) : step;
  const top = nice * 4;
  const x = (i) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const fmt = (v) => (metric === 'orders' ? count(Math.round(v)) : v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : count(Math.round(v)));
  const every = Math.ceil(points.length / 7);

  function onMove(event) {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  }

  return (
    <div className="dash-chart">
      <svg viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`Daily ${metric}`}>
        <defs>
          {lines.map((line) => (
            <linearGradient key={line.id} id={`fill-${line.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={line.color} stopOpacity="0.14" />
              <stop offset="100%" stopColor={line.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {[0, 1, 2, 3, 4].map((tick) => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(nice * tick)} y2={y(nice * tick)} stroke="#eef0f3" />
            <text x={pad.l - 10} y={y(nice * tick) + 4} textAnchor="end" className="dash-axis">{fmt(nice * tick)}</text>
          </g>
        ))}
        {points.map((point, i) => (i % every === 0 ? (
          <text key={point.date} x={x(i)} y={H - 8} textAnchor="middle" className="dash-axis">{dayLabel(point.date)}</text>
        ) : null))}
        {lines.map((line) => {
          const coords = line.values.map((v, i) => [x(i), y(v)]);
          const path = smooth(coords);
          return (
            <g key={line.id}>
              {line.dashed ? null : <path d={`${path} L${x(coords.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#fill-${line.id})`} />}
              <path d={path} fill="none" stroke={line.color} strokeWidth={line.dashed ? 1.5 : 2} strokeLinecap="round" strokeDasharray={line.dashed ? '5 5' : undefined} />
            </g>
          );
        })}
        {hover != null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={y(0)} stroke="#cbd2dc" />
            {lines.map((line) => <circle key={line.id} cx={x(hover)} cy={y(line.values[hover])} r="4" fill="#fff" stroke={line.color} strokeWidth="2" />)}
          </g>
        ) : null}
      </svg>
      {hover != null ? (
        <div className="dash-tip" style={{ left: `${(x(hover) / W) * 100}%`, transform: hover > points.length / 2 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}>
          <strong>{dayLabel(points[hover].date)}</strong>
          {lines.map((line) => (
            <span key={line.id}><i style={{ background: line.color }} />{line.name}<b>{metric === 'orders' ? count(line.values[hover]) : aed(line.values[hover])}</b></span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="dash-seg" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} className={value === key ? 'active' : ''} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  );
}

export default function OverviewPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [range, setRange] = useState(14);
  const [metric, setMetric] = useState('revenue');
  const [shown, setShown] = useState(['store1920', 'hamody']);

  const { progress, load: loadWithProgress, fail: failProgress } = useLoadProgress();

  useEffect(() => {
    const controller = new AbortController();
    loadWithProgress('/api/overview?store=all', controller.signal)
      .then((payload) => {
        if (!controller.signal.aborted && payload) setData(payload);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        failProgress();
        setError('Could not load overview');
      });
    return () => controller.abort();
  }, [loadWithProgress, failProgress]);

  const totals = data?.totals;
  const view = useMemo(() => {
    const series = data?.series || [];
    const current = series.slice(-range);
    const previous = series.slice(-range * 2, -range);
    const sum = (rows, id, key) => rows.reduce((acc, row) => acc + (row[id]?.[key] || 0), 0);
    const all = (rows, key) => STORES.reduce((acc, store) => acc + sum(rows, store.id, key), 0);
    const daily = (rows, key, ids = STORES.map((s) => s.id)) => rows.map((row) => ids.reduce((acc, id) => acc + (row[id]?.[key] || 0), 0));
    return { current, previous, sum, all, daily };
  }, [data, range]);

  const revenue = view.all(view.current, 'revenue');
  const orders = view.all(view.current, 'orders');
  const prevRevenue = view.all(view.previous, 'revenue');
  const prevOrders = view.all(view.previous, 'orders');
  const aov = orders ? revenue / orders : 0;
  const prevAov = prevOrders ? prevRevenue / prevOrders : 0;
  const dailyRevenue = view.daily(view.current, 'revenue');
  const dailyOrders = view.daily(view.current, 'orders');
  const lines = [
    ...STORES.filter((store) => shown.includes(store.id)).map((store) => ({ ...store, values: view.daily(view.current, metric, [store.id]) })),
    { id: 'previous', name: 'Previous period', color: '#94a3b8', dashed: true, values: view.daily(view.previous, metric, shown) },
  ];
  const period = view.current.length ? `${dayLabel(view.current[0].date)} – ${dayLabel(view.current.at(-1).date)}` : '';

  function toggle(id) {
    setShown((list) => (list.includes(id) ? (list.length > 1 ? list.filter((item) => item !== id) : list) : [...list, id]));
  }

  const kpis = [
    { id: 'revenue', label: 'Revenue', value: aed(revenue), delta: change(revenue, prevRevenue), spark: dailyRevenue, color: '#1e3a8a', href: '/reports' },
    { id: 'orders', label: 'Orders', value: count(orders), delta: change(orders, prevOrders), spark: dailyOrders, color: '#0f9d8a', href: '/reports/orders' },
    { id: 'aov', label: 'Average order value', value: aed(aov), delta: change(aov, prevAov), spark: dailyRevenue.map((v, i) => (dailyOrders[i] ? v / dailyOrders[i] : 0)), color: '#64748b', href: '/reports' },
  ];

  return (
    <Shell
      title="Overview"
      subtitle={period ? `${period} · compared with the previous ${range} days` : 'Store1920 and Hamody performance'}
      actions={(
        <>
          <Segmented label="Date range" value={range} onChange={setRange} options={RANGES.map((days) => [days, `${days} days`])} />
          <Link className="btn" href="/reports">View reports</Link>
        </>
      )}
    >
      {error ? <div className="error">{error}</div> : null}
      <LoadProgress progress={progress} />
      <section className="dash-kpis">
        {kpis.map((kpi) => (
          <Link className="dash-card dash-kpi" href={kpi.href} key={kpi.id}>
            <span className="dash-label">{kpi.label}</span>
            <b className="dash-value">{data ? kpi.value : '—'}</b>
            <div className="dash-kpi-foot">
              <Delta value={data ? kpi.delta : null} />
              <Spark id={kpi.id} values={kpi.spark} color={kpi.color} />
            </div>
          </Link>
        ))}
        <Link className="dash-card dash-kpi" href="/orders">
          <span className="dash-label">Today</span>
          <b className="dash-value">{totals ? aed(totals.todayRevenue) : '—'}</b>
          <div className="dash-kpi-foot">
            <span className="dash-note">{count(totals?.todayOrders)} orders</span>
            <span className="dash-note">{count(totals?.pendingOrders)} pending overall</span>
          </div>
        </Link>
      </section>

      <section className="dash-grid">
        <article className="dash-card dash-summary">
          <header>
            <div>
              <h2>{metric === 'revenue' ? 'Revenue' : 'Orders'} trend</h2>
              <p>Daily {metric} by store</p>
            </div>
            <Segmented label="Chart metric" value={metric} onChange={setMetric} options={[['revenue', 'Revenue'], ['orders', 'Orders']]} />
          </header>
          <div className="dash-chips">
            {STORES.map((store) => (
              <button key={store.id} type="button" aria-pressed={shown.includes(store.id)} className={shown.includes(store.id) ? 'on' : ''} onClick={() => toggle(store.id)}>
                <i style={{ background: store.color }} />{store.name}
              </button>
            ))}
            <span className="dash-chip-static"><i />Previous {range} days</span>
          </div>
          {view.current.length ? <Chart points={view.current} lines={lines} metric={metric} /> : data || error ? <div className="loading">No trend data.</div> : null}
        </article>

        <article className="dash-card dash-stores">
          <header>
            <div>
              <h2>Stores</h2>
              <p>Last {range} days</p>
            </div>
          </header>
          {STORES.map((store) => {
            const item = data?.stores?.[store.id];
            const stats = item?.stats;
            const storeRevenue = view.sum(view.current, store.id, 'revenue');
            const share = revenue ? (storeRevenue / revenue) * 100 : 0;
            return (
              <div className="dash-store" key={store.id}>
                <div className="dash-store-head">
                  <span className="dash-avatar" style={{ background: store.color }}>{store.name[0]}</span>
                  <div>
                    <strong>{store.name}</strong>
                    <small>{count(view.sum(view.current, store.id, 'orders'))} orders</small>
                  </div>
                  <div className="dash-store-rev">
                    <b>{data ? aed(storeRevenue) : '—'}</b>
                    <Delta value={change(storeRevenue, view.sum(view.previous, store.id, 'revenue'))} />
                  </div>
                </div>
                {item && !item.ok ? <p className="error">{item.error}</p> : (
                  <>
                    <div className="dash-share" title={`${share.toFixed(1)}% of revenue`}><i style={{ width: `${share}%`, background: store.color }} /></div>
                    <dl>
                      <div><dt>Products</dt><dd>{stats ? count(stats.products) : '—'}</dd></div>
                      <div><dt>Pending</dt><dd>{stats ? count(stats.pendingOrders) : '—'}</dd></div>
                      <div><dt>Low stock</dt><dd>{stats ? count(stats.lowStock) : '—'}</dd></div>
                    </dl>
                    <Link className="dash-link" href={`/orders?store=${store.id}`}>View orders →</Link>
                  </>
                )}
              </div>
            );
          })}
          <div className="dash-catalog">
            <div><span>Published products</span><b>{totals ? `${count(totals.publishedProducts)} / ${count(totals.products)}` : '—'}</b></div>
            <div><span>Out of stock</span><b>{totals ? count(totals.outOfStock) : '—'}</b></div>
          </div>
        </article>
      </section>

      <section className="dash-card dash-latest">
        <header>
          <div>
            <h2>Recent orders</h2>
            <p>Latest activity across both stores</p>
          </div>
          <Link className="btn tiny ghost" href="/orders">View all</Link>
        </header>
        <div className="dash-table">
          {!data ? (error ? <div className="loading">Latest orders are not available.</div> : null) : (
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Store</th>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Date</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {(data?.recentOrders || []).map((order) => (
                  <tr key={`${order.storeId}-${order.id}`}>
                    <td className="order-no"><Link href={`/orders?q=${encodeURIComponent(order.orderNumber || '')}`}>#{order.orderNumber || '—'}</Link></td>
                    <td><span className={`pill ${order.storeId}`}>{order.storeName}</span></td>
                    <td>{order.customer}</td>
                    <td><span className={`status ${statusClass(order.status)}`}>{String(order.status || '—').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())}</span></td>
                    <td className="muted">{when(order.createdAt)}</td>
                    <td className="order-total num">{money(order.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </Shell>
  );
}
