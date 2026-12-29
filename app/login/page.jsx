'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

const ERRORS = {
  'auth/invalid-credential': 'Wrong email, username, or password.',
  'auth/wrong-password': 'Wrong email, username, or password.',
  'auth/user-not-found': 'No account uses this email yet. Create a password first.',
  'auth/invalid-email': 'Enter a valid email or username.',
  'auth/email-already-in-use': 'This email already has an account. Sign in or reset the password.',
  'auth/weak-password': 'Use a password with at least 6 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
  'auth/user-disabled': 'This account is disabled.',
  'auth/popup-closed-by-user': '',
  'auth/cancelled-popup-request': '',
  'auth/popup-blocked': 'Allow pop-ups for this site to sign in with Google.',
  'auth/unauthorized-domain': 'Google sign-in is not enabled for this web address yet. Use email and password.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
  'auth/account-exists-with-different-credential': 'This email uses another sign-in method. Try Google or email and password.',
};

function message(error) {
  if (error?.code && error.code in ERRORS) return ERRORS[error.code];
  return error?.message || 'Could not sign in. Try again.';
}

function LoginForm() {
  const searchParams = useSearchParams();
  const invite = searchParams.get('invite') || '';
  const next = searchParams.get('next') || '';
  const [mode, setMode] = useState('signin');
  const [email, setEmail] = useState(invite);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [ready, setReady] = useState(false);
  const firebase = useRef(null);

  useEffect(() => {
    let ignore = false;
    (async () => {
      try {
        const [response, app, auth] = await Promise.all([fetch('/api/login'), import('firebase/app'), import('firebase/auth')]);
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Sign-in is not available.');
        const instance = app.getApps()[0] || app.initializeApp(payload.config);
        const client = auth.getAuth(instance);
        await auth.setPersistence(client, auth.inMemoryPersistence);
        firebase.current = { ...auth, client };
        if (!ignore) setReady(true);
      } catch (err) {
        if (!ignore) setError(message(err));
      }
    })();
    return () => { ignore = true; };
  }, []);

  function switchMode(value) {
    setMode(value);
    setError('');
    setNotice('');
    setPassword('');
  }

  async function openDashboard(user) {
    const fb = firebase.current;
    const idToken = await user.getIdToken(true);
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const payload = await response.json().catch(() => ({}));
    if (payload.code === 'unverified') {
      await fb.sendEmailVerification(user).catch(() => null);
      await fb.signOut(fb.client);
      setMode('signin');
      setPassword('');
      setNotice(`We sent a verification link to ${user.email}. Open it, then sign in here.`);
      return;
    }
    await fb.signOut(fb.client);
    if (!response.ok) throw new Error(payload.error || 'Could not sign in.');
    const target = next.startsWith('/') && !next.startsWith('//') ? next : payload.home || '/';
    window.location.replace(target);
  }

  async function run(kind, task) {
    if (!firebase.current) return;
    setBusy(kind);
    setError('');
    setNotice('');
    try {
      await task(firebase.current);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy('');
    }
  }

  const google = () => run('google', async (fb) => {
    const provider = new fb.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account', ...(email ? { login_hint: email } : {}) });
    const { user } = await fb.signInWithPopup(fb.client, provider);
    await openDashboard(user);
  });

  const submit = (event) => {
    event.preventDefault();
    const address = email.trim();
    run('email', async (fb) => {
      const resolved = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve-login', login: address }),
      });
      const resolvedPayload = await resolved.json().catch(() => ({}));
      if (!resolved.ok) throw new Error(resolvedPayload.error || 'Could not check this account.');
      const loginEmail = resolvedPayload.email || address;
      if (mode === 'reset') {
        if (!loginEmail.includes('@') || loginEmail.endsWith('@users.stores.althakeel.com')) {
          throw new Error('This username has no inbox. Ask the super admin to reset the password.');
        }
        await fb.sendPasswordResetEmail(fb.client, loginEmail);
        setMode('signin');
        setNotice(`If ${loginEmail} has an account, a password reset link is on its way.`);
        return;
      }
      const { user } = mode === 'create'
        ? await fb.createUserWithEmailAndPassword(fb.client, loginEmail, password)
        : await fb.signInWithEmailAndPassword(fb.client, loginEmail, password);
      await openDashboard(user);
    });
  };

  const title = { signin: 'HAM Store Hub', create: 'Create your password', reset: 'Reset your password' }[mode];
  const intro = {
    signin: invite ? 'You have been invited. Sign in with this email to open the dashboard.' : 'Sign in to see both store orders, product lists, and SKU comparison.',
    create: 'Use the email your invite was sent to.',
    reset: 'We will email you a link to choose a new password. Username-only accounts need the super admin to set a new password.',
  }[mode];

  return (
    <form className="login-card auth-card" onSubmit={submit}>
      <img className="login-logo" src="/logos/hub-logo.png" alt="HAM Store Hub" width="480" height="215" />
      <div className="login-badge">
        <span className="pill store1920">Store1920</span>
        <span className="pill hamody">Hamody</span>
      </div>
      <h1>{title}</h1>
      <p>{intro}</p>

      {mode !== 'reset' ? (
        <>
          <button className="google-btn" type="button" disabled={!ready || Boolean(busy)} onClick={google}>
            <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
              <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
              <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
            </svg>
            {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
          </button>
          <div className="auth-or"><span>or</span></div>
        </>
      ) : null}

      <input type="text" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email or username" aria-label="Email or username" autoComplete="username" required />
      {mode !== 'reset' ? (
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder={mode === 'create' ? 'New password' : 'Password'}
          aria-label="Password"
          autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
          minLength={mode === 'create' ? 6 : undefined}
          required
        />
      ) : null}
      <button type="submit" disabled={!ready || Boolean(busy)}>
        {busy === 'email' ? 'Please wait…' : { signin: 'Sign in', create: 'Create account', reset: 'Send reset link' }[mode]}
      </button>
      {error ? <div className="error" role="alert">{error}</div> : null}
      {notice ? <div className="auth-notice" role="status">{notice}</div> : null}

      <div className="auth-links">
        {mode === 'signin' ? (
          <>
            <button className="auth-link" type="button" onClick={() => switchMode('create')}>First time? Create a password</button>
            <button className="auth-link" type="button" onClick={() => switchMode('reset')}>Forgot password?</button>
          </>
        ) : <button className="auth-link" type="button" onClick={() => switchMode('signin')}>Back to sign in</button>}
      </div>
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
