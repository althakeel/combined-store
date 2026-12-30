'use client';

import { useEffect, useMemo, useState } from 'react';
import { otherStoreId } from '@/lib/copyOptions';
import { DETAIL_GROUPS } from '@/lib/detailGroups';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const MODES = [
  { value: 'replace', label: 'Copy all selected details', hint: 'The selected details on {target} are replaced with {source}.' },
  { value: 'keep', label: 'Skip empty source fields', hint: '{target} keeps its own value wherever {source} is empty.' },
  { value: 'fill', label: 'Fill empty fields only', hint: 'Only empty fields on {target} are filled from {source}.' },
];
const BATCH = 50;

async function post(body) {
  const response = await fetch('/api/compare/details', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Could not merge product details');
  return payload;
}

const pairOf = (row) => ({ store1920: row.store1920.id, hamody: row.hamody.id });

function DetailValue({ storeId, value, active }) {
  return (
    <div className={`detail-value${active ? ' active' : ''}`}>
      <b>{STORE_NAMES[storeId]}</b>
      {value.images?.length ? (
        <span className="detail-thumbs">
          {value.images.map((url) => <img key={url} src={url} alt="" loading="lazy" />)}
        </span>
      ) : null}
      <p dir="auto">{value.text || 'Empty'}</p>
    </div>
  );
}

export default function MergeDetailsModal({ rows, editable, focusGroup = '', kicker = '', title = '', onClose, onDone }) {
  const single = rows.length === 1 ? rows[0] : null;
  const [sourceStore, setSourceStore] = useState('store1920');
  const [mode, setMode] = useState('replace');
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(Boolean(single));
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(() => (focusGroup ? new Set([focusGroup]) : null));

  useEffect(() => {
    if (!single) return undefined;
    let ignore = false;
    post({ preview: true, item: pairOf(single) })
      .then((payload) => { if (!ignore) setPreview(payload.groups || []); })
      .catch((err) => { if (!ignore) setError(err.message); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [single]);

  const groups = useMemo(() => {
    const counts = {};
    if (preview) for (const group of preview) counts[group.key] = 1;
    else for (const row of rows) for (const key of row.details || []) counts[key] = (counts[key] || 0) + 1;
    return DETAIL_GROUPS.filter((group) => counts[group.key]).map((group) => ({ ...group, count: counts[group.key] }));
  }, [rows, preview]);

  const chosen = groups.filter((group) => !picked || picked.has(group.key)).map((group) => group.key);
  const chosenSet = new Set(chosen);
  const target = otherStoreId(sourceStore);
  const affected = preview ? (chosen.length ? rows : []) : rows.filter((row) => (row.details || []).some((key) => chosenSet.has(key)));
  const current = MODES.find((item) => item.value === mode);

  function toggle(key) {
    const next = new Set(chosen);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPicked(next);
  }

  async function confirm() {
    setSaving(true);
    setError('');
    const result = { updated: 0, skipped: 0, errors: [] };
    try {
      for (let i = 0; i < affected.length; i += BATCH) {
        const batch = affected.slice(i, i + BATCH);
        setProgress(`Merging ${Math.min(i + batch.length, affected.length)} of ${affected.length}…`);
        const payload = await post({ confirm: true, items: batch.map(pairOf), sourceStore, groups: chosen, mode });
        result.updated += payload.updated || 0;
        result.skipped += payload.skipped || 0;
        result.errors.push(...(payload.errors || []));
      }
      const skipped = result.skipped ? ` ${result.skipped} had nothing to change.` : '';
      onDone?.(`Copied ${STORE_NAMES[sourceStore]} details to ${result.updated} ${STORE_NAMES[target]} ${result.updated === 1 ? 'product' : 'products'}.${skipped}`, result);
    } catch (err) {
      if (result.updated) {
        onDone?.(`Copied details to ${result.updated} products before stopping.`, { ...result, errors: [...result.errors, { error: err.message }] });
        return;
      }
      setError(err.message || 'Could not merge product details');
      setSaving(false);
      setProgress('');
    }
  }

  return (
    <div className="send-overlay" onClick={() => { if (!saving) onClose?.(); }}>
      <div className="send-card detail-card" role="dialog" aria-modal="true" aria-labelledby="merge-details-title" onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">{kicker || (editable ? 'Merge product details' : 'Product detail differences')}</p>
        <h2 id="merge-details-title">{title || (single ? single.name || single.sku : `Merge details for ${rows.length} products`)}</h2>
        <p className="muted">
          {single ? `${single.sku} · ` : ''}Price, stock and published status stay as they are on each store.
        </p>

        {editable ? (
          <div className="detail-top">
          <div className="tabs filter-chips">
            {['store1920', 'hamody'].map((storeId) => (
              <button key={storeId} type="button" className={sourceStore === storeId ? 'active' : ''} disabled={saving} onClick={() => setSourceStore(storeId)}>
                Use {STORE_NAMES[storeId]} details
              </button>
            ))}
          </div>
          {groups.length > 1 ? (
            <button className="btn tiny ghost" type="button" disabled={saving} onClick={() => setPicked(chosen.length === groups.length ? new Set() : null)}>
              {chosen.length === groups.length ? 'Untick all' : 'Tick all details'}
            </button>
          ) : null}
          </div>
        ) : null}

        {loading ? <p className="muted">Loading details…</p> : null}
        {!loading && preview && !preview.length ? <p className="send-note">These products now have the same details.</p> : null}

        {preview?.length ? (
          <div className="detail-list">
            {[...preview].sort((a, b) => Number(b.key === focusGroup) - Number(a.key === focusGroup)).map((group) => {
              const on = chosenSet.has(group.key);
              return (
                <section className="detail-group" key={group.key}>
                  {editable ? (
                    <label className="bulk-check">
                      <input type="checkbox" checked={on} disabled={saving} onChange={() => toggle(group.key)} />
                      {group.label}
                    </label>
                  ) : <strong>{group.label}</strong>}
                  {group.fields.map((field) => (
                    <div className="detail-field" key={field.label}>
                      <span>{field.label}</span>
                      <div>
                        <DetailValue storeId="store1920" value={field.store1920} active={editable && on && sourceStore === 'store1920'} />
                        <DetailValue storeId="hamody" value={field.hamody} active={editable && on && sourceStore === 'hamody'} />
                      </div>
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
        ) : null}

        {!single && groups.length ? (
          <div className="send-options">
            {groups.map((group) => (
              <label className="bulk-check" key={group.key}>
                <input type="checkbox" checked={chosenSet.has(group.key)} disabled={saving} onChange={() => toggle(group.key)} />
                {group.label} ({group.count})
              </label>
            ))}
          </div>
        ) : null}

        {editable && groups.length ? (
          <>
            <div className="tabs filter-chips detail-modes">
              {MODES.map((item) => (
                <button key={item.value} type="button" className={mode === item.value ? 'active' : ''} disabled={saving} onClick={() => setMode(item.value)}>
                  {item.label}
                </button>
              ))}
            </div>
            <p className="send-note">
              {current.hint.replace('{target}', STORE_NAMES[target]).replace('{source}', STORE_NAMES[sourceStore])}
            </p>
          </>
        ) : null}

        {progress ? <p className="muted">{progress}</p> : null}
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>{editable ? 'Cancel' : 'Close'}</button>
          {editable ? (
            <button className="btn" type="button" disabled={saving || loading || !affected.length} onClick={confirm}>
              {saving ? 'Saving…' : `Update ${affected.length} on ${STORE_NAMES[target]}`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
