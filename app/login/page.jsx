'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    setLoading(false);
    if (!response.ok) {
      setError('Wrong password');
      return;
    }
    router.push(searchParams.get('next') || '/');
    router.refresh();
  }

  return (
    <form className="login-card" onSubmit={onSubmit}>
      <div className="login-badge">
        <span className="pill store1920">Store1920</span>
        <span className="pill hamody">Hamody</span>
      </div>
      <h1>HAM Store Hub</h1>
      <p>Sign in to see both store orders, product lists, and SKU comparison.</p>
      <input
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="Dashboard password"
        autoFocus
      />
      <button type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Open dashboard'}</button>
      {error ? <div className="error">{error}</div> : null}
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="login-wrap">
      <div className="login-orb one" />
      <div className="login-orb two" />
      <div className="login-orb three" />
      <Suspense fallback={<div className="login-card">Loading…</div>}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
