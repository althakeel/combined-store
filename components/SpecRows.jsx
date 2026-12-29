'use client';

import { useState } from 'react';

function splitRow(line) {
  const [left, ...rest] = String(line).split('|');
  return [left.replace(/ $/, ''), rest.join('|').replace(/^ /, '')];
}

export default function SpecRows({ value, onChange, rtl = false, editable = true }) {
  const [mode, setMode] = useState('rows');
  const lines = value ? String(value).split('\n') : [];
  const rows = lines.map(splitRow);
  const write = (next) => onChange(next.map(([a, b]) => `${a} | ${b}`).join('\n'));

  return (
    <div className="spec-rows" dir={rtl ? 'rtl' : 'ltr'}>
      {mode === 'text' ? (
        <textarea rows="8" dir={rtl ? 'rtl' : 'ltr'} aria-label={rtl ? 'Arabic spec rows' : 'Spec rows'} value={value} onChange={(event) => onChange(event.target.value)} placeholder={rtl ? 'الخاصية | القيمة' : 'Property | Value'} />
      ) : (
        <>
          {rows.map(([left, right], index) => (
            <div className="spec-row" key={index}>
              <input aria-label={`Property ${index + 1}`} dir={rtl ? 'rtl' : 'ltr'} placeholder={rtl ? 'الخاصية' : 'Property'} value={left} onChange={(event) => write(rows.map((row, i) => (i === index ? [event.target.value.replace(/\|/g, '/'), row[1]] : row)))} />
              <input aria-label={`Value ${index + 1}`} dir={rtl ? 'rtl' : 'ltr'} placeholder={rtl ? 'القيمة' : 'Value'} value={right} onChange={(event) => write(rows.map((row, i) => (i === index ? [row[0], event.target.value] : row)))} />
              {editable ? <button type="button" className="pe-icon danger" aria-label={`Remove row ${index + 1}`} onClick={() => write(rows.filter((_, i) => i !== index))}>×</button> : null}
            </div>
          ))}
          {!rows.length ? <p className="spec-empty">{rtl ? 'لا توجد مواصفات' : 'No specifications yet'}</p> : null}
        </>
      )}
      {editable ? (
        <div className="pe-inline" dir="ltr">
          {mode === 'rows' ? <button type="button" className="btn ghost tiny" onClick={() => write([...rows, ['', '']])}>+ Add row</button> : null}
          <button type="button" className="pe-link" onClick={() => setMode(mode === 'rows' ? 'text' : 'rows')}>{mode === 'rows' ? 'Paste as text' : 'Edit as rows'}</button>
        </div>
      ) : null}
    </div>
  );
}
