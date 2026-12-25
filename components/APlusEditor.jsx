'use client';

import { useState } from 'react';

function moveItem(list, from, to) {
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

async function uploadFile(storeId, file) {
  const body = new FormData();
  body.append('storeId', storeId);
  body.append('file', file);
  const response = await fetch('/api/upload', { method: 'POST', body });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.url) throw new Error(payload.error || 'Could not upload file');
  return payload;
}

async function pdfPages(file) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  const count = Math.min(pdf.numPages, 20);
  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.6 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    if (blob) pages.push(new File([blob], `${file.name.replace(/\.pdf$/i, '')}-page-${pageNumber}.jpg`, { type: 'image/jpeg' }));
  }
  return pages;
}

function isPdf(file) {
  return file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name || '');
}

function isVideo(file) {
  return String(file?.type || '').startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file?.name || '');
}

function ImageColumn({ title, hint, images, displayUrls, onChange }) {
  return (
    <div className="aplus-column">
      <div>
        <b>{title}</b>
        <p className="muted">{hint}</p>
      </div>
      {images.length ? images.map((url, index) => (
        <div key={`${url}-${index}`} className="aplus-module">
          <img src={displayUrls[index] || url} alt="" />
          <div className="row-actions">
            <small>Module {index + 1}</small>
            <button type="button" className="btn ghost tiny" disabled={index === 0} onClick={() => onChange(moveItem(images, index, index - 1), moveItem(displayUrls, index, index - 1))}>Up</button>
            <button type="button" className="btn ghost tiny" disabled={index === images.length - 1} onClick={() => onChange(moveItem(images, index, index + 1), moveItem(displayUrls, index, index + 1))}>Down</button>
            <button type="button" className="btn ghost tiny" onClick={() => onChange(images.filter((_, itemIndex) => itemIndex !== index), displayUrls.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
          </div>
        </div>
      )) : <p className="muted">No A+ images yet.</p>}
    </div>
  );
}

function HtmlBlock({ label, value, dir, onChange, onInsert, busy }) {
  return (
    <div className="aplus-html">
      <div className="edit-label-row">
        <b>{label}</b>
        <label className="btn ghost tiny aplus-file">
          Add image, PDF, or video
          <input
            type="file"
            accept="image/*,video/*,application/pdf"
            hidden
            disabled={busy}
            onChange={(event) => {
              onInsert(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      </div>
      <textarea rows="6" dir={dir} value={value} onChange={(event) => onChange(event.target.value)} placeholder="HTML for headings, tables, images, and PDF embeds" />
      {value ? <div className="aplus-preview" dir={dir} dangerouslySetInnerHTML={{ __html: value }} /> : null}
    </div>
  );
}

export default function APlusEditor({ storeId, form, setField, bothStores }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function addFiles(fileList, { imagesKey, urlsKey, htmlKey }) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setBusy(true);
    setError('');
    try {
      let images = [...(form[imagesKey] || [])];
      let urls = [...(form[urlsKey] || [])];
      let html = String(form[htmlKey] || '');
      for (const file of files) {
        if (isPdf(file)) {
          const uploadedPdf = await uploadFile(storeId, file);
          html += `\n<iframe src="${uploadedPdf.url}" title="${file.name}" width="100%" height="640"></iframe>`;
          const pages = await pdfPages(file);
          for (const page of pages) {
            const uploadedPage = await uploadFile(storeId, page);
            images.push(uploadedPage.url);
            urls.push(uploadedPage.displayUrl || uploadedPage.url);
          }
        } else if (isVideo(file)) {
          const uploaded = await uploadFile(storeId, file);
          html += `\n<video src="${uploaded.url}" controls width="100%"></video>`;
        } else {
          const uploaded = await uploadFile(storeId, file);
          images.push(uploaded.url);
          urls.push(uploaded.displayUrl || uploaded.url);
          html += `\n<img src="${uploaded.url}" alt="" />`;
        }
      }
      setField({
        [imagesKey]: images,
        [urlsKey]: urls,
        [htmlKey]: html.trim(),
      });
    } catch (uploadError) {
      setError(uploadError?.message || 'Could not upload A+ file');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="edit-section">
      <p className="muted">Amazon-style A+ modules. Upload images or a PDF for desktop and mobile, and edit the HTML. PDF pages are added as images so the storefront can show them.</p>
      {bothStores ? <p className="send-note">A+ images and uploads stay with the store you loaded. HTML is saved to both stores when Both stores is selected.</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {busy ? <p className="muted">Uploading A+ files…</p> : null}

      <div className="row-actions">
        <label className="btn tiny aplus-file">
          Upload desktop images or PDF
          <input type="file" accept="image/*,application/pdf" multiple hidden disabled={busy} onChange={(event) => {
            addFiles(event.target.files, { imagesKey: 'aPlusDesktopImages', urlsKey: 'aPlusDesktopImageUrls', htmlKey: 'aPlusDesktop' });
            event.target.value = '';
          }} />
        </label>
        <label className="btn tiny aplus-file">
          Upload mobile images or PDF
          <input type="file" accept="image/*,application/pdf" multiple hidden disabled={busy} onChange={(event) => {
            addFiles(event.target.files, { imagesKey: 'aPlusMobileImages', urlsKey: 'aPlusMobileImageUrls', htmlKey: 'aPlusMobile' });
            event.target.value = '';
          }} />
        </label>
      </div>

      <div className="aplus-grid">
        <ImageColumn
          title="Desktop A+ images"
          hint="Wide banners for laptop and desktop."
          images={form.aPlusDesktopImages || []}
          displayUrls={form.aPlusDesktopImageUrls || []}
          onChange={(images, urls) => setField({ aPlusDesktopImages: images, aPlusDesktopImageUrls: urls })}
        />
        <ImageColumn
          title="Mobile A+ images"
          hint="Taller images for phones."
          images={form.aPlusMobileImages || []}
          displayUrls={form.aPlusMobileImageUrls || []}
          onChange={(images, urls) => setField({ aPlusMobileImages: images, aPlusMobileImageUrls: urls })}
        />
      </div>

      <HtmlBlock label="Desktop A+ HTML" value={form.aPlusDesktop} onChange={(value) => setField({ aPlusDesktop: value })} busy={busy} onInsert={(files) => addFiles(files, { imagesKey: 'aPlusDesktopImages', urlsKey: 'aPlusDesktopImageUrls', htmlKey: 'aPlusDesktop' })} />
      <HtmlBlock label="Mobile A+ HTML" value={form.aPlusMobile} onChange={(value) => setField({ aPlusMobile: value })} busy={busy} onInsert={(files) => addFiles(files, { imagesKey: 'aPlusMobileImages', urlsKey: 'aPlusMobileImageUrls', htmlKey: 'aPlusMobile' })} />
      <HtmlBlock label="Desktop A+ HTML Arabic" value={form.aPlusDesktopAr} dir="rtl" onChange={(value) => setField({ aPlusDesktopAr: value })} busy={busy} onInsert={(files) => addFiles(files, { imagesKey: 'aPlusDesktopImages', urlsKey: 'aPlusDesktopImageUrls', htmlKey: 'aPlusDesktopAr' })} />
      <HtmlBlock label="Mobile A+ HTML Arabic" value={form.aPlusMobileAr} dir="rtl" onChange={(value) => setField({ aPlusMobileAr: value })} busy={busy} onInsert={(files) => addFiles(files, { imagesKey: 'aPlusMobileImages', urlsKey: 'aPlusMobileImageUrls', htmlKey: 'aPlusMobileAr' })} />
    </div>
  );
}
