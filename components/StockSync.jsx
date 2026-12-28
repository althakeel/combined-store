'use client';

import { useEffect, useRef, useState } from 'react';

export function useStockSync(onChange, paused = false) {
  const [status, setStatus] = useState(null);
  const handler = useRef(onChange);
  const seen = useRef(null);
  handler.current = onChange;

  useEffect(() => {
    let stopped = false;
    let timer;
    async function poll() {
      try {
        const response = await fetch('/api/stock-sync', { cache: 'no-store' });
        if (response.ok && !stopped) setStatus(await response.json());
      } catch {
        // Try again on the next poll.
      }
      if (!stopped) timer = setTimeout(poll, 5000);
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const version = status?.version;
  useEffect(() => {
    if (version === undefined) return;
    if (seen.current === null) {
      seen.current = version;
      return;
    }
    if (paused || seen.current === version) return;
    seen.current = version;
    handler.current?.();
  }, [version, paused]);

  return status;
}

export default function StockSync({ status }) {
  if (!status) return null;
  const failed = Boolean(status.error);
  const label = failed ? 'Stock sync retrying' : status.live ? 'Live stock sync on' : 'Auto stock sync on';
  const at = status.changedAt || status.lastRunAt;
  const title = failed
    ? status.error
    : `Stock changes on either store are copied to the other automatically.${at ? ` Last update ${new Date(at).toLocaleTimeString()}.` : ''}`;
  return (
    <span className={`stock-sync${failed ? ' bad' : ''}`} title={title} role="status">
      <i />{label}
    </span>
  );
}
