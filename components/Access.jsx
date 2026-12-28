'use client';

import { createContext, useContext, useEffect, useMemo } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { canEdit, canView, homeFor, sectionFor } from '@/lib/access';

const AccessContext = createContext({ user: null, section: '', editable: false });

export default function AccessProvider({ user, children }) {
  const pathname = usePathname();
  const router = useRouter();
  const section = sectionFor(pathname);
  const allowed = !section || canView(user, section);
  const home = homeFor(user);
  const value = useMemo(() => ({ user, section, editable: canEdit(user, section) }), [user, section]);

  useEffect(() => {
    if (!allowed && pathname === '/' && home) router.replace(home);
  }, [allowed, pathname, home, router]);

  if (!allowed && pathname === '/' && home) return null;

  return (
    <AccessContext.Provider value={value}>
      {allowed ? children : (
        <div className="no-access">
          <div className="send-card">
            <img className="lp-logo" src="/logos/hub-logo.png" alt="HAM Store Hub" width="480" height="215" />
            <h2>{home ? 'You do not have access to this page' : 'No pages are shared with you yet'}</h2>
            <p className="muted">Signed in as {user.email}. Ask the super admin to give you access.</p>
            <div className="send-actions">
              <button className="btn ghost" type="button" onClick={async () => { await fetch('/api/logout', { method: 'POST' }); window.location.href = '/login'; }}>Sign out</button>
              {home ? <button className="btn" type="button" onClick={() => router.replace(home)}>Go to my pages</button> : null}
            </div>
          </div>
        </div>
      )}
    </AccessContext.Provider>
  );
}

export function useAccess() {
  return useContext(AccessContext);
}

export function useCanEdit() {
  return useContext(AccessContext).editable;
}
