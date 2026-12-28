'use client';

import { useEffect, useState } from 'react';

export default function useHubSearch(apply, applyNow) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const initial = url.searchParams.get('q');
    if (initial) {
      apply(initial);
      applyNow?.(initial);
      url.searchParams.delete('q');
      window.history.replaceState(window.history.state, '', url.pathname + url.search);
    }
    setReady(true);
    const onSearch = (event) => apply(event.detail);
    window.addEventListener('hub-search', onSearch);
    return () => window.removeEventListener('hub-search', onSearch);
  }, [apply, applyNow]);
  return ready;
}
