'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { resetOpeningLoader, skipOpeningLoader } from '@/components/LoadProgress';
import { useAccess } from '@/components/Access';
import { SECTIONS, canView, homeFor, sectionFor } from '@/lib/access';

const ICONS = {
  home: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  orders: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4',
  truck: 'M2 6h12v10H2zM14 9h4l3 3v4h-7M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  compare: 'M7 4 3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7',
  warehouse: 'M3 21V9l9-6 9 6v12M7 21v-9h10v9M7 16h10M3 21h18',
  supplier: 'M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5M9 10h.01M15 10h.01',
  cost: 'M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  report: 'M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h5',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  fold: 'M15 6l-6 6 6 6',
  unfold: 'M9 6l6 6-6 6',
  team: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
};

function Icon({ name }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

const GROUPS = [
  {
    label: 'Dashboard',
    links: [{ href: '/', label: 'Overview', icon: 'home' }],
  },
  {
    label: 'Operations',
    links: [
      { href: '/orders', label: 'Orders', icon: 'orders' },
      { href: '/manifest', label: 'Manifest', icon: 'truck' },
    ],
  },
  {
    label: 'Analytics',
    links: [
      { href: '/reports', label: 'Reports', icon: 'chart', also: ['/reports/products'] },
      { href: '/reports/orders', label: 'Orders report', icon: 'report' },
    ],
  },
  {
    label: 'Catalogue',
    links: [
      { href: '/products', label: 'Products', icon: 'box' },
      { href: '/compare', label: 'Compare products', icon: 'compare' },
      { href: '/product-cost', label: 'Product cost', icon: 'cost' },
    ],
  },
  {
    label: 'Warehouse',
    links: [
      { href: '/inventory', label: 'Inventory', icon: 'warehouse' },
      { href: '/suppliers', label: 'Suppliers', icon: 'supplier' },
    ],
  },
  {
    label: 'Admin',
    links: [{ href: '/team', label: 'Team access', icon: 'team' }],
  },
];

const SIDE_KEY = 'hub-side-collapsed';

export default function Shell({ title, subtitle, actions, children, bare }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, section, editable } = useAccess();
  const groups = GROUPS
    .map((group) => ({ ...group, links: group.links.filter((link) => canView(user, sectionFor(link.href))) }))
    .filter((group) => group.links.length);
  const viewOnly = Boolean(user) && !editable && SECTIONS.some((item) => item.id === section && item.edit);
  const canSearch = canView(user, 'orders') || canView(user, 'products');
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => { setCollapsed(window.localStorage.getItem(SIDE_KEY) === '1'); }, []);
  useEffect(() => {
    setMenuOpen(false);
    if (pathname === '/manifest' || pathname === '/team' || pathname.startsWith('/reports')) skipOpeningLoader();
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen && !confirmSignOut) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (confirmSignOut) {
        if (!signingOut) setConfirmSignOut(false);
      } else setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, confirmSignOut, signingOut]);

  const isActive = (link) => pathname === link.href || Boolean(link.also?.includes(pathname));

  function toggleSide() {
    const next = !collapsed;
    setCollapsed(next);
    window.localStorage.setItem(SIDE_KEY, next ? '1' : '0');
  }

  function submitSearch(event) {
    event.preventDefault();
    const text = search.trim();
    if (!text) return;
    const wantsOrders = /^#?\d{5,7}$/.test(text);
    const target = (wantsOrders && canView(user, 'orders')) || !canView(user, 'products') ? '/orders' : '/products';
    const value = text.replace(/^#/, '');
    setSearch('');
    if (pathname === target) {
      window.dispatchEvent(new CustomEvent('hub-search', { detail: value }));
      return;
    }
    router.push(`${target}?q=${encodeURIComponent(value)}`);
  }

  async function logout() {
    setSigningOut(true);
    await fetch('/api/logout', { method: 'POST' });
    resetOpeningLoader();
    window.location.replace('/login');
  }

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''} ${collapsed ? 'side-collapsed' : ''}`}>
      <header className="hub-bar">
        <button className="hub-menu" type="button" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}><Icon name="menu" /></button>
        <Link className="brand" href={homeFor(user) || '/'} aria-label="HAM Store Hub" title="HAM Store Hub">
          <img className="hub-logo" src="/logos/hub-logo.png" alt="HAM Store Hub" width="480" height="215" />
        </Link>
        {canSearch ? (
          <form className="hub-search" onSubmit={submitSearch} role="search">
            <Icon name="search" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search order # or product" aria-label="Search orders or products" onKeyDown={(event) => { if (event.key === 'Enter') submitSearch(event); }} />
          </form>
        ) : null}
        <div className="hub-stores">
          <a href="https://www.store1920.com" target="_blank" rel="noreferrer" title="Open Store1920"><i className="dot store1920" />Store1920</a>
          <a href="https://www.hamody.com" target="_blank" rel="noreferrer" title="Open Hamody"><i className="dot hamody" />Hamody</a>
        </div>
        {user ? (
          <div className="hub-user" title={user.email}>
            {user.photo ? <img src={user.photo} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{(user.name || user.email)[0].toUpperCase()}</span>}
            <span className="hub-user-text">
              <b>{user.name || user.email.split('@')[0]}</b>
              <small>{user.superAdmin ? 'Super admin' : user.email}</small>
            </span>
          </div>
        ) : null}
      </header>
      {menuOpen ? <div className="side-backdrop" onClick={() => setMenuOpen(false)} /> : null}
      <aside className="side">
        <div className="side-top">
          <img className="hub-logo" src="/logos/hub-logo.png" alt="HAM Store Hub" width="480" height="215" />
          <button className="side-close" type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)}><Icon name="close" /></button>
        </div>
        <nav className="nav" aria-label="Main">
          {groups.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-label">{group.label}</p>
              {group.links.map((link) => {
                const active = isActive(link);
                return (
                  <Link key={link.href} href={link.href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} title={link.label} onClick={() => setMenuOpen(false)}>
                    <Icon name={link.icon} />
                    <span className="nav-text">{link.label}</span>
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <button className="side-fold" type="button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={toggleSide}>
            <Icon name={collapsed ? 'unfold' : 'fold'} />
            <span className="nav-text">Collapse</span>
          </button>
          <button className="side-signout" type="button" title="Sign out" onClick={() => setConfirmSignOut(true)}>
            <Icon name="logout" />
            <span className="nav-text">Sign out</span>
          </button>
        </div>
      </aside>
      {confirmSignOut ? (
        <div className="send-overlay" onClick={() => { if (!signingOut) setConfirmSignOut(false); }}>
          <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="signout-title" onClick={(event) => event.stopPropagation()}>
            <p className="send-kicker">Sign out</p>
            <h2 id="signout-title">Sign out of HAM Store Hub?</h2>
            <p className="muted">You will need to sign in again to open Store1920 and Hamody.</p>
            <div className="send-actions">
              <button className="btn ghost" type="button" disabled={signingOut} onClick={() => setConfirmSignOut(false)}>Cancel</button>
              <button className="btn danger" type="button" disabled={signingOut} onClick={logout}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <main className={`main ${bare ? 'main-bare' : ''}`}>
        {bare ? null : (
          <div className="top">
            <div>
              <h1>{title}{viewOnly ? <span className="view-only">View only</span> : null}</h1>
              {subtitle ? <p>{subtitle}</p> : null}
            </div>
            {actions ? <div className="top-actions no-print">{actions}</div> : null}
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
