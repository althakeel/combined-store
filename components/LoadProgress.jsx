'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const STORAGE_KEY = 'load-progress-details';
const COLORS = ['#1e3a8a', '#0f9d8a', '#6366f1', '#d97706', '#0ea5e9', '#be185d'];
const RING = 2 * Math.PI * 20;

function seconds(ms) {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

let opened = false;

export function resetOpeningLoader() {
  opened = false;
}

export function skipOpeningLoader() {
  opened = true;
}

export function useLoadProgress() {
  const [progress, setProgress] = useState(null);
  const active = useRef(0);

  const load = useCallback(async (url, signal) => {
    const id = ++active.current;
    const startedAt = Date.now();
    const opening = !opened;
    const update = (next) => {
      if (active.current !== id || signal?.aborted) return;
      if (!next.loading) opened = true;
      setProgress({ startedAt, opening, ...next });
    };
    update({ percent: 0, label: 'Connecting to the server', detail: '', timings: [], loading: true });
    const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}progress=1`, { signal });
    if (response.status === 401) {
      window.location.href = '/login';
      return null;
    }
    if (!response.ok) throw new Error('Could not load data');
    if (!response.headers.get('content-type')?.includes('ndjson') || !response.body) {
      const data = await response.json();
      update({ percent: 100, label: 'Done', detail: '', timings: [], loading: false, elapsed: Date.now() - startedAt });
      return data;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result = null;
    let plan = [];
    const handle = (line) => {
      if (!line.trim()) return;
      const message = JSON.parse(line);
      if (message.plan) plan = message.plan;
      if (message.type === 'progress') update({ ...message, plan, loading: true, receivedAt: Date.now() });
      else if (message.type === 'error') throw new Error(message.error);
      else if (message.type === 'done') {
        result = message.data;
        update({ percent: 100, label: 'Done', detail: '', plan, timings: message.timings, loading: false, elapsed: Date.now() - startedAt });
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    }
    handle(buffer);
    if (!result) throw new Error('Loading stopped early');
    return result;
  }, []);

  const fail = useCallback(() => {
    opened = true;
    setProgress(null);
  }, []);
  return { progress, load, fail };
}

export default function LoadProgress({ progress }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setOpen(window.localStorage.getItem(STORAGE_KEY) === '1');
  }, []);

  const loading = Boolean(progress?.loading);
  useEffect(() => {
    if (!loading) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [loading]);

  if (!progress) return null;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  };

  const elapsed = loading ? now - progress.startedAt : progress.elapsed;
  const steps = [...(progress.timings || [])];
  const fractions = loading ? progress.fractions : null;
  if (fractions) {
    const since = Math.max(0, now - (progress.receivedAt || now));
    for (const item of progress.plan || []) {
      if (!steps.some((step) => step.id === item.id)) steps.push({ id: item.id, label: item.label, ms: (progress.elapsed || 0) + since, current: true });
    }
  } else if (loading && progress.step) {
    const spent = steps.reduce((sum, step) => sum + step.ms, 0);
    const serverNow = (progress.elapsed || 0) + (now - (progress.receivedAt || now));
    steps.push({ id: progress.step, label: progress.label, ms: Math.max(0, serverNow - spent), current: true });
  }
  const longest = Math.max(1, ...steps.map((step) => step.ms));
  const slowest = steps.reduce((best, step) => (!best || step.ms > best.ms ? step : best), null);
  const percent = Math.max(0, Math.min(100, progress.percent || 0));
  const plan = progress.plan?.length ? progress.plan : [...new Map(steps.map((step) => [step.id, { id: step.id, label: step.label, short: step.label }])).values()];
  const currentIndex = plan.findIndex((step) => step.id === progress.step);
  const colorOf = (id) => COLORS[Math.max(0, plan.findIndex((step) => step.id === id)) % COLORS.length];
  const total = Math.max(1, steps.reduce((sum, step) => sum + step.ms, 0));
  const spentOn = (id) => steps.filter((step) => step.id === id).reduce((sum, step) => sum + step.ms, 0);
  const peak = Math.max(longest, ...plan.map((step) => spentOn(step.id)));

  const overlay = loading && progress.opening;
  const card = (
    <section className={`lp ${loading ? 'is-loading' : 'is-done'}${loading && !overlay ? ' is-inline' : ''}${open ? ' is-open' : ''}`}>
      {overlay ? <img className="lp-logo" src="/logos/hub-logo.png" alt="HAM Store Hub" width="480" height="215" /> : null}
      <div className="lp-main">
        <div
          className="lp-ring"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={loading ? progress.label : 'Loaded'}
        >
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <circle className="lp-ring-bg" cx="24" cy="24" r="20" />
            <circle className="lp-ring-fg" cx="24" cy="24" r="20" strokeDasharray={RING} strokeDashoffset={RING * (1 - Math.max(0.03, percent / 100))} />
          </svg>
          <span>{loading ? <>{percent}<small>%</small></> : '✓'}</span>
        </div>

        <div className="lp-body">
          <div className="lp-head">
            <div className="lp-title">
              <strong>{loading ? progress.label : `Loaded in ${seconds(elapsed)}`}</strong>
              <span>
                {loading
                  ? progress.detail || (currentIndex >= 0 ? `Step ${currentIndex + 1} of ${plan.length}` : 'Please wait')
                  : slowest ? `Slowest step: ${slowest.label} (${seconds(slowest.ms)})` : 'All steps finished'}
              </span>
            </div>
            {loading ? <span className="lp-time">{overlay ? seconds(elapsed) : `${percent}% · ${seconds(elapsed)}`}</span> : null}
            <button type="button" className="lp-toggle" onClick={toggle} aria-expanded={open}>
              {open ? 'Hide timing' : 'Show timing'}
            </button>
          </div>

          {loading && plan.length ? (
            <ol className="lp-track">
              {plan.map((step, index) => {
                const part = fractions ? fractions[step.id] || 0 : progress.fraction || 0;
                const state = fractions
                  ? (part >= 1 ? 'done' : 'now')
                  : currentIndex < 0 ? 'todo' : index < currentIndex ? 'done' : index === currentIndex ? 'now' : 'todo';
                const fill = state === 'done' ? 100 : state === 'now' ? Math.max(15, part * 100) : 0;
                return (
                  <li key={step.id} className={state} title={step.label}>
                    <i><b style={{ width: `${fill}%` }} /></i>
                    <span>{step.short}</span>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {loading && !plan.length ? <div className="lp-wait"><b /></div> : null}

          {!loading && steps.length ? (
            <div className="lp-split" aria-hidden="true">
              {steps.map((step, index) => (
                <b key={`${step.id}-${index}`} title={`${step.label}: ${seconds(step.ms)}`} style={{ flexGrow: Math.max(step.ms, total * 0.01), background: colorOf(step.id) }} />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {open && steps.length ? (
        <ul className="lp-steps">
          {plan.map((item) => {
            const ms = spentOn(item.id);
            const seen = steps.some((step) => step.id === item.id);
            const current = loading && (fractions ? (fractions[item.id] || 0) < 1 : progress.step === item.id);
            const slow = !current && item.id === slowest?.id;
            return (
              <li key={item.id} className={current ? 'current' : seen ? '' : 'pending'}>
                <em style={{ background: colorOf(item.id) }} />
                <span>{item.label}{slow ? <small>Slowest</small> : null}</span>
                <i><b style={{ width: `${seen ? Math.max(2, (ms / peak) * 100) : 0}%`, background: colorOf(item.id) }} /></i>
                <strong>{seen ? seconds(ms) : '—'}</strong>
                <small className="lp-share">{seen ? `${Math.round((ms / total) * 100)}%` : ''}</small>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );

  if (!overlay) return card;
  return createPortal(<div className="lp-overlay">{card}</div>, document.body);
}
  