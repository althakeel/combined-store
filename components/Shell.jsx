'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Overview', icon: '◉' },
  { href: '/orders', label: 'Orders', icon: '▤' },
  { href: '/manifest', label: 'Manifest', icon: '☰' },
  { href: '/products', label: 'Products', icon: '▦' },
  { href: '/compare', label: 'Compare products', icon: '⇄' },
  { href: '/product-cost', label: 'Product cost', icon: '¤' },
  { href: '/reports', label: 'Reports', icon: '▥', also: ['/reports/products'] },
  { href: '/reports/orders', label: 'Orders report', icon: '▧' },
];

export default function Shell({ title, subtitle, children }) {
  const pathname = usePathname();
  const router = useRouter();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function logout() {
    setSigningOut(true);
    await fetch('/api/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="logo-mark">H</div>
          <div>
            HAM Store Hub
            <span>Store1920 + Hamody</span>
          </div>
        </div>
        <nav className="nav">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={pathname === link.href || link.also?.includes(pathname) ? 'active' : ''}>
              <span>{link.icon}</span>
              {link.label}
            </Link>
          ))}
        </nav>
        <button className="side-signout" type="button" onClick={() => setConfirmSignOut(true)}>Sign out</button>
      </aside>
      {confirmSignOut ? (
        <div className="send-overlay" onClick={() => { if (!signingOut) setConfirmSignOut(false); }}>
          <div className="send-card" role="dialog" aria-modal="true" aria-labelledby="signout-title" onClick={(event) => event.stopPropagation()}>
            <p className="send-kicker">Sign out</p>
            <h2 id="signout-title">Sign out of HAM Store Hub?</h2>
            <p className="muted">You will need the dashboard password to open Store1920 and Hamody again.</p>
            <div className="row-actions">
              <button className="btn" type="button" disabled={signingOut} onClick={logout}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
              <button className="btn ghost" type="button" disabled={signingOut} onClick={() => setConfirmSignOut(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
      <main className="main">
        <div className="top">
          <div>
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}
