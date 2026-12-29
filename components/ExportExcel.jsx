'use client';

import { useState } from 'react';

export default function ExportExcel({ kind, filters, selected, count, disabled, onError }) {
  const [busy, setBusy] = useState(false);
  const label = selected ? `Export ${selected.length} selected` : 'Export Excel';

  async function download() {
    setBusy(true);
    onError?.('');
    try {
      const response = await fetch(`/api/export/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters, selected }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || 'Could not create the Excel file');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = String(response.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || `${kind}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      onError?.(err.message || 'Could not create the Excel file');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      className="btn ghost"
      type="button"
      disabled={busy || disabled}
      title={selected ? 'Download the selected products as Excel' : `Download all ${count ?? ''} results in this filter as Excel`}
      onClick={download}
    >
      {busy ? 'Exporting…' : label}
    </button>
  );
}
