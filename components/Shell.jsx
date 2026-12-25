'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';

const LINKS = [
  { href: '/', label: 'Overview', icon: '◉' },
  { href: '/orders', label: 'Orders', icon: '▤' },
  { href: '/products', label: 'Products', icon: '▦' },
  { href: '/compare', label: 'Compare products', icon: '⇄' },
];

export default function Shell({ title, subtitle, children }) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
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
            <Link key={link.href} href={link.href} className={pathname === link.href ? 'active' : ''}>
              <span>{link.icon}</span>
              {link.label}
            </Link>
          ))}
        </nav>
        <form onSubmit={(event) => { event.preventDefault(); logout(); }}>
          <button type="submit">Sign out</button>
        </form>
      </aside>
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
