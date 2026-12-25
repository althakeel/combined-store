'use client';

import { useEffect, useState } from 'react';
import APlusEditor from '@/components/APlusEditor';
import DropDown, { MultiDropDown } from '@/components/DropDown';
import { money } from '@/lib/format';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const SECTIONS = [
  ['basics', 'Basics'],
  ['media', 'Media'],
  ['pricing', 'Pricing'],
  ['english', 'English'],
  ['arabic', 'Arabic'],
  ['specs', 'Specs'],
  ['aplus', 'A+ Content'],
  ['seo', 'SEO'],
  ['shipping', 'Shipping'],
  ['variants', 'Variants'],
];
const COUNTRIES = [
  ['AE', 'UAE'],
  ['SA', 'Saudi Arabia'],
  ['QA', 'Qatar'],
  ['KW', 'Kuwait'],
  ['OM', 'Oman'],
  ['BH', 'Bahrain'],
];

function plainText(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function rowsToText(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => `${row?.[0] || ''} | ${row?.[1] || ''}`).join('\n');
}

function textToRows(value) {
  return String(value || '').split('\n').map((line) => {
    const [left, ...rest] = line.split('|');
    return [String(left || '').trim(), rest.join('|').trim()];
  }).filter((row) => row[0] || row[1]);
}

function keepHtml(next, plain, html) {
  return next === plain ? html : next;
}

function arabicPrice(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return '';
  return new Intl.NumberFormat('ar-AE', { style: 'currency', currency: 'AED' }).format(numeric);
}

function hasArabic(product) {
  return Boolean(String(product?.nameAr || product?.shortDescriptionAr || product?.descriptionAr || '').trim());
}

function formFromProduct(product) {
  const shortDescription = plainText(product?.shortDescription);
  const description = plainText(product?.description);
  const shortDescriptionAr = plainText(product?.shortDescriptionAr);
  const descriptionAr = plainText(product?.descriptionAr);
  const shortDescription2 = plainText(product?.shortDescription2);
  const shortDescription2Ar = plainText(product?.shortDescription2Ar);
  return {
    name: product?.name || '',
    nameAr: product?.nameAr || '',
    slug: product?.slug || '',
    useProductsPath: Boolean(product?.useProductsPath),
    brand: product?.brand || '',
    brandAr: product?.brandAr || '',
    sku: product?.sku || '',
    barcode: product?.barcode || '',
    supplierName: product?.supplierName || '',
    categorySlugs: product?.categorySlugs || [],
    price: String(product?.price ?? ''),
    compareAt: String(product?.compareAt ?? ''),
    costPrice: String(product?.costPrice ?? ''),
    priceAr: product?.priceAr || '',
    AEDAr: product?.AEDAr || '',
    stockQuantity: String(product?.stockQuantity ?? ''),
    published: Boolean(product?.published),
    inStock: Boolean(product?.inStock),
    soldCount: String(product?.soldCount ?? '0'),
    fastDelivery: Boolean(product?.fastDelivery),
    priceHistoryEnabled: Boolean(product?.priceHistoryEnabled),
    freeShippingEligible: Boolean(product?.freeShippingEligible),
    allowReturn: product?.allowReturn !== false,
    allowReplacement: product?.allowReplacement !== false,
    codDisabledOutsideUae: Boolean(product?.codDisabledOutsideUae),
    hsCode: product?.hsCode || '',
    originCountry: product?.originCountry || '',
    shippingWeightKg: String(product?.shippingWeightKg ?? ''),
    lengthCm: String(product?.lengthCm ?? ''),
    widthCm: String(product?.widthCm ?? ''),
    heightCm: String(product?.heightCm ?? ''),
    customShippingCharge: product?.customShippingCharge || '',
    customShippingCharges: { ...(product?.customShippingCharges || {}) },
    customShippingDays: { ...(product?.customShippingDays || {}) },
    shortDescription,
    shortDescriptionHtml: product?.shortDescription || '',
    shortDescriptionPlain: shortDescription,
    shortDescriptionAr,
    shortDescriptionArHtml: product?.shortDescriptionAr || '',
    shortDescriptionArPlain: shortDescriptionAr,
    shortDescription2,
    shortDescription2Html: product?.shortDescription2 || '',
    shortDescription2Plain: shortDescription2,
    shortDescription2Ar,
    shortDescription2ArHtml: product?.shortDescription2Ar || '',
    shortDescription2ArPlain: shortDescription2Ar,
    description,
    descriptionHtml: product?.description || '',
    descriptionPlain: description,
    descriptionAr,
    descriptionArHtml: product?.descriptionAr || '',
    descriptionArPlain: descriptionAr,
    aboutThisItemTitle: product?.aboutThisItemTitle || '',
    aboutThisItemTitleAr: product?.aboutThisItemTitleAr || '',
    descriptionTabTitle: product?.descriptionTabTitle || '',
    descriptionTabTitleAr: product?.descriptionTabTitleAr || '',
    specificationTabTitle: product?.specificationTabTitle || '',
    specificationTabTitleAr: product?.specificationTabTitleAr || '',
    specTableEnabled: product?.specTableEnabled !== false,
    specTableTitle: product?.specTableTitle || '',
    specTableTitleAr: product?.specTableTitleAr || '',
    specTableRowsText: rowsToText(product?.specTableRows),
    specTableRowsArText: rowsToText(product?.specTableRowsAr),
    aPlusDesktop: product?.aPlusDesktop || '',
    aPlusMobile: product?.aPlusMobile || '',
    aPlusDesktopAr: product?.aPlusDesktopAr || '',
    aPlusMobileAr: product?.aPlusMobileAr || '',
    aPlusDesktopImages: Array.isArray(product?.aPlusDesktopImages) ? product.aPlusDesktopImages : [],
    aPlusMobileImages: Array.isArray(product?.aPlusMobileImages) ? product.aPlusMobileImages : [],
    aPlusDesktopImageUrls: Array.isArray(product?.aPlusDesktopImageUrls) ? product.aPlusDesktopImageUrls : [],
    aPlusMobileImageUrls: Array.isArray(product?.aPlusMobileImageUrls) ? product.aPlusMobileImageUrls : [],
    imageAspectRatio: product?.imageAspectRatio || '1:1',
    cardVideoPreviewEnabled: product?.cardVideoPreviewEnabled !== false,
    cardVideoPreviewDelaySec: String(product?.cardVideoPreviewDelaySec ?? '24'),
    badges: Array.isArray(product?.badges) ? product.badges.join(', ') : '',
    deliveredBy: product?.deliveredBy || '',
    soldBy: product?.soldBy || '',
    paymentInfo: product?.paymentInfo || '',
    tags: Array.isArray(product?.tags) ? product.tags.join(', ') : '',
    seoTitle: product?.seoTitle || '',
    seoH1: product?.seoH1 || '',
    seoH1Ar: product?.seoH1Ar || '',
    seoDescription: product?.seoDescription || '',
    seoKeywords: Array.isArray(product?.seoKeywords) ? product.seoKeywords.join(', ') : '',
    images: Array.isArray(product?.images) ? product.images : [],
    imageUrls: Array.isArray(product?.imageUrls) ? product.imageUrls : [],
    variants: Array.isArray(product?.variants) ? product.variants : [],
    bulkPricing: Array.isArray(product?.bulkPricing) ? product.bulkPricing : [],
    showArabic: hasArabic(product),
  };
}

function payloadFromForm(form) {
  return {
    name: form.name,
    nameAr: form.nameAr,
    slug: form.slug,
    useProductsPath: form.useProductsPath,
    brand: form.brand,
    brandAr: form.brandAr,
    sku: form.sku,
    barcode: form.barcode,
    supplierName: form.supplierName,
    categorySlugs: form.categorySlugs,
    price: form.price,
    compareAt: form.compareAt,
    costPrice: form.costPrice,
    priceAr: form.priceAr,
    AEDAr: form.AEDAr,
    stockQuantity: form.stockQuantity,
    published: form.published,
    inStock: form.inStock,
    soldCount: form.soldCount,
    fastDelivery: form.fastDelivery,
    priceHistoryEnabled: form.priceHistoryEnabled,
    freeShippingEligible: form.freeShippingEligible,
    allowReturn: form.allowReturn,
    allowReplacement: form.allowReplacement,
    codDisabledOutsideUae: form.codDisabledOutsideUae,
    hsCode: form.hsCode,
    originCountry: form.originCountry,
    shippingWeightKg: form.shippingWeightKg,
    lengthCm: form.lengthCm,
    widthCm: form.widthCm,
    heightCm: form.heightCm,
    customShippingCharge: form.customShippingCharge,
    customShippingCharges: form.customShippingCharges,
    customShippingDays: form.customShippingDays,
    shortDescription: keepHtml(form.shortDescription, form.shortDescriptionPlain, form.shortDescriptionHtml),
    shortDescriptionAr: keepHtml(form.shortDescriptionAr, form.shortDescriptionArPlain, form.shortDescriptionArHtml),
    shortDescription2: keepHtml(form.shortDescription2, form.shortDescription2Plain, form.shortDescription2Html),
    shortDescription2Ar: keepHtml(form.shortDescription2Ar, form.shortDescription2ArPlain, form.shortDescription2ArHtml),
    description: keepHtml(form.description, form.descriptionPlain, form.descriptionHtml),
    descriptionAr: keepHtml(form.descriptionAr, form.descriptionArPlain, form.descriptionArHtml),
    aboutThisItemTitle: form.aboutThisItemTitle,
    aboutThisItemTitleAr: form.aboutThisItemTitleAr,
    descriptionTabTitle: form.descriptionTabTitle,
    descriptionTabTitleAr: form.descriptionTabTitleAr,
    specificationTabTitle: form.specificationTabTitle,
    specificationTabTitleAr: form.specificationTabTitleAr,
    specTableEnabled: form.specTableEnabled,
    specTableTitle: form.specTableTitle,
    specTableTitleAr: form.specTableTitleAr,
    specTableRows: textToRows(form.specTableRowsText),
    specTableRowsAr: textToRows(form.specTableRowsArText),
    aPlusDesktop: form.aPlusDesktop,
    aPlusMobile: form.aPlusMobile,
    aPlusDesktopAr: form.aPlusDesktopAr,
    aPlusMobileAr: form.aPlusMobileAr,
    aPlusDesktopImages: form.aPlusDesktopImages,
    aPlusMobileImages: form.aPlusMobileImages,
    imageAspectRatio: form.imageAspectRatio,
    cardVideoPreviewEnabled: form.cardVideoPreviewEnabled,
    cardVideoPreviewDelaySec: form.cardVideoPreviewDelaySec,
    badges: form.badges.split(',').map((badge) => badge.trim()).filter(Boolean),
    deliveredBy: form.deliveredBy,
    soldBy: form.soldBy,
    paymentInfo: form.paymentInfo,
    tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    seoTitle: form.seoTitle,
    seoH1: form.seoH1,
    seoH1Ar: form.seoH1Ar,
    seoDescription: form.seoDescription,
    seoKeywords: form.seoKeywords.split(',').map((tag) => tag.trim()).filter(Boolean),
    images: form.images,
    variants: form.variants,
    bulkPricing: form.bulkPricing,
  };
}

export default function ProductEditPanel({ listings, onClose, onSaved }) {
  const listingKey = (listings || []).map((item) => `${item.storeId}:${item.productId}`).join('|');
  const [details, setDetails] = useState({});
  const [source, setSource] = useState('store1920');
  const [target, setTarget] = useState('both');
  const [form, setForm] = useState(() => formFromProduct(null));
  const [section, setSection] = useState('basics');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [translating, setTranslating] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;
    const available = (listings || []).filter((item) => item?.storeId && item?.productId);
    async function load() {
      setLoading(true);
      setError('');
      const next = {};
      for (const listing of available) {
        const response = await fetch(`/api/product?store=${listing.storeId}&id=${listing.productId}`);
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (!ignore) setError(payload.error || `Could not open ${STORE_NAMES[listing.storeId]}`);
          continue;
        }
        next[listing.storeId] = payload;
      }
      if (ignore) return;
      const firstStore = next.store1920 ? 'store1920' : 'hamody';
      setDetails(next);
      setSource(firstStore);
      setTarget(next.store1920 && next.hamody ? 'both' : firstStore);
      setForm(formFromProduct(next[firstStore]));
      setSection('basics');
      setLoading(false);
    }
    load();
    return () => { ignore = true; };
  }, [listingKey]);

  function setField(patch) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function loadFrom(storeId) {
    if (!details[storeId]) return;
    setSource(storeId);
    setForm(formFromProduct(details[storeId]));
  }

  async function translateField(englishKey, arabicKey, kind) {
    const english = String(form[englishKey] || '').trim();
    if (!english) {
      setError(kind === 'name' ? 'Enter the English product name first.' : 'Enter the English text first.');
      return;
    }
    setTranslating(arabicKey);
    setError('');
    const response = await fetch('/api/translate-arabic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: english, kind }),
    });
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    const payload = await response.json().catch(() => ({}));
    setTranslating('');
    if (!response.ok || !payload.arabic) {
      setError(payload.error || 'Could not translate to Arabic');
      return;
    }
    setField({ [arabicKey]: payload.arabic, showArabic: true });
  }

  function TranslateButton({ englishKey, arabicKey, kind }) {
    return (
      <button
        type="button"
        className="btn ghost tiny"
        disabled={loading || saving || Boolean(translating)}
        onClick={() => translateField(englishKey, arabicKey, kind)}
      >
        {translating === arabicKey ? 'Translating…' : 'Translate to Arabic'}
      </button>
    );
  }

  const categoryOptions = details[source]?.categoryOptions || [];
  const supplierOptions = details[source]?.supplierOptions || [];

  async function save(event) {
    event.preventDefault();
    const available = (listings || []).filter((item) => item?.storeId && item?.productId && details[item.storeId]);
    const targets = target === 'both' ? available : available.filter((item) => item.storeId === target);
    if (!targets.length) {
      setError('Choose a store to save.');
      return;
    }
    if (!form.name.trim()) {
      setError('Product name is required.');
      return;
    }
    setSaving(true);
    setError('');
    const response = await fetch('/api/product/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targets: targets.map((item) => ({ storeId: item.storeId, productId: item.productId })),
        sourceStoreId: source,
        applyStoreSpecific: target !== 'both',
        ...payloadFromForm(form),
      }),
    });
    const payload = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setError(payload.error || 'Could not save product');
      return;
    }
    const names = targets.map((item) => STORE_NAMES[item.storeId]).join(' and ');
    onSaved?.(`Saved ${payload.product?.name || 'product'} on ${names}.`, payload);
  }

  const image = form.imageUrls[0] || details[source]?.image || '';
  const pricesDiffer = details.store1920 && details.hamody && Number(details.store1920.price) !== Number(details.hamody.price);
  const arabicDiffer = details.store1920 && details.hamody && String(details.store1920.nameAr || '') !== String(details.hamody.nameAr || '');

  return (
    <div className="edit-popup" onClick={() => { if (!saving) onClose?.(); }}>
      <form className="panel edit-panel edit-panel-full" role="dialog" aria-modal="true" aria-labelledby="edit-product-title" onClick={(event) => event.stopPropagation()} onSubmit={save}>
        <div className="edit-head">
          {image ? <img src={image} alt="" /> : <div className="edit-photo empty" />}
          <div>
            <p className="send-kicker">Product details</p>
            <h2 id="edit-product-title">Edit product</h2>
            <p className="muted">{form.sku || 'No SKU'} · Store1920 and Hamody fields, including Arabic.</p>
          </div>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Close</button>
        </div>
        {loading ? <p className="muted">Loading product details…</p> : null}
        {error ? <p className="error">{error}</p> : null}

        <div className="edit-stores">
          {['store1920', 'hamody'].map((storeId) => (
            details[storeId] ? (
              <button key={storeId} type="button" className={`edit-store ${source === storeId ? 'active' : ''}`} onClick={() => loadFrom(storeId)}>
                <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                <b>{money(details[storeId].price)}</b>
                <small>Stock {details[storeId].stockQuantity} · Cost {money(details[storeId].costPrice)}</small>
                <small>{hasArabic(details[storeId]) ? 'Arabic details saved' : 'No Arabic name yet'}</small>
              </button>
            ) : (
              <div key={storeId} className="edit-store missing">
                <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                <small>Not listed</small>
              </div>
            )
          ))}
        </div>
        {pricesDiffer ? <p className="send-note">The two stores currently have different prices. Saving both stores writes the price below to each one.</p> : null}
        {arabicDiffer ? <p className="send-note">The two stores currently have different Arabic names. Click a store card to load that store, or save both to write the Arabic fields below to each one.</p> : null}

        <div className="tabs filter-chips">
          {details.store1920 && details.hamody ? <button type="button" className={target === 'both' ? 'active' : ''} onClick={() => setTarget('both')}>Both stores</button> : null}
          {details.store1920 ? <button type="button" className={target === 'store1920' ? 'active' : ''} onClick={() => setTarget('store1920')}>Store1920 only</button> : null}
          {details.hamody ? <button type="button" className={target === 'hamody' ? 'active' : ''} onClick={() => setTarget('hamody')}>Hamody only</button> : null}
        </div>

        <div className="tabs filter-chips edit-jumps">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" className={section === id ? 'active' : ''} onClick={() => setSection(id)}>{label}</button>
          ))}
        </div>

        {section === 'basics' ? (
          <div className="edit-section">
            <label>
              <span className="edit-label-row">Product name <TranslateButton englishKey="name" arabicKey="nameAr" kind="name" /></span>
              <textarea rows="2" value={form.name} onChange={(event) => setField({ name: event.target.value })} />
            </label>
            <label>
              <span className="edit-label-row">Arabic name <TranslateButton englishKey="name" arabicKey="nameAr" kind="name" /></span>
              <textarea rows="2" dir="rtl" value={form.nameAr} onChange={(event) => setField({ nameAr: event.target.value, showArabic: true })} />
            </label>
            <div className="mini-grid">
              <label>
                <span className="edit-label-row">Brand <TranslateButton englishKey="brand" arabicKey="brandAr" kind="brand" /></span>
                <input value={form.brand} onChange={(event) => setField({ brand: event.target.value })} />
              </label>
              <label>
                <span className="edit-label-row">Arabic brand <TranslateButton englishKey="brand" arabicKey="brandAr" kind="brand" /></span>
                <input dir="rtl" value={form.brandAr} onChange={(event) => setField({ brandAr: event.target.value, showArabic: true })} />
              </label>
            </div>
            <div className="mini-grid">
              <label>SKU<input value={form.sku} onChange={(event) => setField({ sku: event.target.value })} /></label>
              <label>Slug<input value={form.slug} onChange={(event) => setField({ slug: event.target.value })} /></label>
            </div>
            <div className="mini-grid">
              <label>Supplier barcode<input value={form.barcode} onChange={(event) => setField({ barcode: event.target.value })} /></label>
              <label>Supplier
                <DropDown
                  ariaLabel="Supplier"
                  searchable
                  value={form.supplierName}
                  onChange={(supplierName) => setField({ supplierName })}
                  options={[
                    { value: '', label: 'No supplier' },
                    ...supplierOptions.map((name) => ({ value: name, label: name })),
                    ...(form.supplierName && !supplierOptions.includes(form.supplierName)
                      ? [{ value: form.supplierName, label: form.supplierName }]
                      : []),
                  ]}
                />
              </label>
            </div>
            <div className="mini-grid">
              <label>Stock<input type="number" value={form.stockQuantity} onChange={(event) => setField({ stockQuantity: event.target.value })} /></label>
              <label>Units sold<input type="number" value={form.soldCount} onChange={(event) => setField({ soldCount: event.target.value })} /></label>
            </div>
            <div className="edit-checks">
              <label className="check"><input type="checkbox" checked={form.published} onChange={(event) => setField({ published: event.target.checked })} /> Online</label>
              <label className="check"><input type="checkbox" checked={form.inStock} onChange={(event) => setField({ inStock: event.target.checked })} /> In stock</label>
              <label className="check"><input type="checkbox" checked={form.fastDelivery} onChange={(event) => setField({ fastDelivery: event.target.checked })} /> Fast delivery</label>
              <label className="check"><input type="checkbox" checked={form.priceHistoryEnabled} onChange={(event) => setField({ priceHistoryEnabled: event.target.checked })} /> Price history</label>
              <label className="check"><input type="checkbox" checked={form.freeShippingEligible} onChange={(event) => setField({ freeShippingEligible: event.target.checked })} /> Free shipping</label>
              <label className="check"><input type="checkbox" checked={form.allowReturn} onChange={(event) => setField({ allowReturn: event.target.checked })} /> Return 7d</label>
              <label className="check"><input type="checkbox" checked={form.allowReplacement} onChange={(event) => setField({ allowReplacement: event.target.checked })} /> Replace 7d</label>
              <label className="check"><input type="checkbox" checked={form.codDisabledOutsideUae} onChange={(event) => setField({ codDisabledOutsideUae: event.target.checked })} /> Disable COD outside UAE</label>
              <label className="check"><input type="checkbox" checked={form.useProductsPath} onChange={(event) => setField({ useProductsPath: event.target.checked })} /> Use /products/ URL</label>
            </div>
            <label>Categories
              <MultiDropDown
                ariaLabel="Categories"
                placeholder="Choose categories"
                values={form.categorySlugs}
                onChange={(categorySlugs) => setField({ categorySlugs })}
                options={categoryOptions.filter((item) => item.slug).map((item) => ({
                  value: item.slug,
                  label: item.name,
                  hint: item.nameAr || '',
                }))}
              />
            </label>
          </div>
        ) : null}

        {section === 'media' ? (
          <div className="edit-section">
            <label>Image aspect ratio
              <DropDown
                ariaLabel="Image aspect ratio"
                value={form.imageAspectRatio}
                onChange={(imageAspectRatio) => setField({ imageAspectRatio })}
                options={['1:1', '4:5', '3:4', '16:9'].map((ratio) => ({ value: ratio, label: ratio }))}
              />
            </label>
            <div className="edit-gallery">
              {form.imageUrls.map((url, index) => (
                <div key={`${url}-${index}`} className="edit-gallery-item">
                  <img src={url} alt="" />
                  <small>Slot {index + 1}{index === 0 ? ' · main' : ''}</small>
                  <div className="row-actions">
                    <button type="button" className="btn ghost tiny" disabled={index === 0} onClick={() => {
                      const images = [...form.images];
                      const imageUrls = [...form.imageUrls];
                      [images[index - 1], images[index]] = [images[index], images[index - 1]];
                      [imageUrls[index - 1], imageUrls[index]] = [imageUrls[index], imageUrls[index - 1]];
                      setField({ images, imageUrls });
                    }}>Up</button>
                    <button type="button" className="btn ghost tiny" disabled={index === form.images.length - 1} onClick={() => {
                      const images = [...form.images];
                      const imageUrls = [...form.imageUrls];
                      [images[index + 1], images[index]] = [images[index], images[index + 1]];
                      [imageUrls[index + 1], imageUrls[index]] = [imageUrls[index], imageUrls[index + 1]];
                      setField({ images, imageUrls });
                    }}>Down</button>
                    <button type="button" className="btn ghost tiny" onClick={() => setField({
                      images: form.images.filter((_, itemIndex) => itemIndex !== index),
                      imageUrls: form.imageUrls.filter((_, itemIndex) => itemIndex !== index),
                    })}>Remove</button>
                  </div>
                </div>
              ))}
            </div>
            {!form.images.length ? <p className="muted">No product images.</p> : null}
            <label className="check"><input type="checkbox" checked={form.cardVideoPreviewEnabled} onChange={(event) => setField({ cardVideoPreviewEnabled: event.target.checked })} /> Delay video on product cards</label>
            <label>Delay after video loads (seconds)<input type="number" value={form.cardVideoPreviewDelaySec} onChange={(event) => setField({ cardVideoPreviewDelaySec: event.target.value })} /></label>
            {target === 'both' ? <p className="send-note">Images and slug stay with the store you loaded. Saving both stores updates names, Arabic, prices, stock, descriptions, and SEO on both.</p> : null}
          </div>
        ) : null}

        {section === 'pricing' ? (
          <div className="edit-section">
            <div className="mini-grid">
              <label>Sale price<input type="number" step="0.01" value={form.price} onChange={(event) => setField({ price: event.target.value })} /></label>
              <label>Regular price<input type="number" step="0.01" value={form.compareAt} onChange={(event) => setField({ compareAt: event.target.value })} /></label>
            </div>
            <label>Product cost<input type="number" step="0.01" value={form.costPrice} onChange={(event) => setField({ costPrice: event.target.value })} /></label>
            <div className="mini-grid">
              <label>Arabic sale price<input dir="rtl" value={form.priceAr} onChange={(event) => setField({ priceAr: event.target.value })} /></label>
              <label>Arabic regular price<input dir="rtl" value={form.AEDAr} onChange={(event) => setField({ AEDAr: event.target.value })} /></label>
            </div>
            <button type="button" className="btn ghost" onClick={() => setField({ priceAr: arabicPrice(form.price), AEDAr: arabicPrice(form.compareAt), showArabic: true })}>Translate all prices to Arabic</button>
          </div>
        ) : null}

        {section === 'english' ? (
          <div className="edit-section">
            <label>
              <span className="edit-label-row">Short description <TranslateButton englishKey="shortDescription" arabicKey="shortDescriptionAr" kind="description" /></span>
              <textarea rows="4" value={form.shortDescription} onChange={(event) => setField({ shortDescription: event.target.value })} />
            </label>
            <label>
              <span className="edit-label-row">2nd short description <TranslateButton englishKey="shortDescription2" arabicKey="shortDescription2Ar" kind="description" /></span>
              <textarea rows="3" value={form.shortDescription2} onChange={(event) => setField({ shortDescription2: event.target.value })} />
            </label>
            <label>
              <span className="edit-label-row">About this item title <TranslateButton englishKey="aboutThisItemTitle" arabicKey="aboutThisItemTitleAr" kind="name" /></span>
              <input value={form.aboutThisItemTitle} onChange={(event) => setField({ aboutThisItemTitle: event.target.value })} />
            </label>
            <div className="mini-grid">
              <label>Description tab<input value={form.descriptionTabTitle} onChange={(event) => setField({ descriptionTabTitle: event.target.value })} /></label>
              <label>Specification tab<input value={form.specificationTabTitle} onChange={(event) => setField({ specificationTabTitle: event.target.value })} /></label>
            </div>
            <label>
              <span className="edit-label-row">Full description <TranslateButton englishKey="description" arabicKey="descriptionAr" kind="description" /></span>
              <textarea rows="8" value={form.description} onChange={(event) => setField({ description: event.target.value })} />
            </label>
          </div>
        ) : null}

        {section === 'arabic' ? (
          <div className="edit-section">
            <div className="row-actions">
              <button type="button" className="btn ghost" onClick={() => setField({ showArabic: !form.showArabic })}>{form.showArabic ? 'Hide Arabic' : 'Enable Arabic'}</button>
            </div>
            {form.showArabic ? (
              <div className="edit-section" dir="rtl">
                <label>
                  <span className="edit-label-row">الاسم العربي <TranslateButton englishKey="name" arabicKey="nameAr" kind="name" /></span>
                  <textarea rows="2" value={form.nameAr} onChange={(event) => setField({ nameAr: event.target.value })} />
                </label>
                <label>
                  <span className="edit-label-row">العلامة التجارية <TranslateButton englishKey="brand" arabicKey="brandAr" kind="brand" /></span>
                  <input value={form.brandAr} onChange={(event) => setField({ brandAr: event.target.value })} />
                </label>
                <label>
                  <span className="edit-label-row">وصف مختصر <TranslateButton englishKey="shortDescription" arabicKey="shortDescriptionAr" kind="description" /></span>
                  <textarea rows="4" value={form.shortDescriptionAr} onChange={(event) => setField({ shortDescriptionAr: event.target.value })} />
                </label>
                <label>
                  <span className="edit-label-row">الوصف المختصر الثاني <TranslateButton englishKey="shortDescription2" arabicKey="shortDescription2Ar" kind="description" /></span>
                  <textarea rows="3" value={form.shortDescription2Ar} onChange={(event) => setField({ shortDescription2Ar: event.target.value })} />
                </label>
                <label>
                  <span className="edit-label-row">عنوان عن هذا المنتج <TranslateButton englishKey="aboutThisItemTitle" arabicKey="aboutThisItemTitleAr" kind="name" /></span>
                  <input value={form.aboutThisItemTitleAr} onChange={(event) => setField({ aboutThisItemTitleAr: event.target.value })} />
                </label>
                <div className="mini-grid">
                  <label>تبويب الوصف<input value={form.descriptionTabTitleAr} onChange={(event) => setField({ descriptionTabTitleAr: event.target.value })} /></label>
                  <label>تبويب المواصفات<input value={form.specificationTabTitleAr} onChange={(event) => setField({ specificationTabTitleAr: event.target.value })} /></label>
                </div>
                <label>
                  <span className="edit-label-row">الوصف الكامل <TranslateButton englishKey="description" arabicKey="descriptionAr" kind="description" /></span>
                  <textarea rows="8" value={form.descriptionAr} onChange={(event) => setField({ descriptionAr: event.target.value })} />
                </label>
              </div>
            ) : <p className="muted">Arabic fields are hidden. Enable Arabic to edit the Store1920 and Hamody Arabic details.</p>}
          </div>
        ) : null}

        {section === 'specs' ? (
          <div className="edit-section">
            <label className="check"><input type="checkbox" checked={form.specTableEnabled} onChange={(event) => setField({ specTableEnabled: event.target.checked })} /> Spec table enabled</label>
            <div className="mini-grid">
              <label>Spec table title<input value={form.specTableTitle} onChange={(event) => setField({ specTableTitle: event.target.value })} /></label>
              <label>Arabic spec title<input dir="rtl" value={form.specTableTitleAr} onChange={(event) => setField({ specTableTitleAr: event.target.value })} /></label>
            </div>
            <label>Spec rows<textarea rows="6" value={form.specTableRowsText} onChange={(event) => setField({ specTableRowsText: event.target.value })} placeholder="Property | Value" /></label>
            <label>Arabic spec rows<textarea rows="6" dir="rtl" value={form.specTableRowsArText} onChange={(event) => setField({ specTableRowsArText: event.target.value })} placeholder="الخاصية | القيمة" /></label>
          </div>
        ) : null}

        {section === 'aplus' ? (
          <APlusEditor storeId={source} form={form} setField={setField} bothStores={target === 'both'} />
        ) : null}

        {section === 'seo' ? (
          <div className="edit-section">
            <label>Tags<input value={form.tags} onChange={(event) => setField({ tags: event.target.value })} placeholder="tag one, tag two" /></label>
            <label>Product badges<input value={form.badges} onChange={(event) => setField({ badges: event.target.value })} placeholder="New, Sale" /></label>
            <label>Meta title<input value={form.seoTitle} onChange={(event) => setField({ seoTitle: event.target.value })} /></label>
            <div className="mini-grid">
              <label>H1<input value={form.seoH1} onChange={(event) => setField({ seoH1: event.target.value })} /></label>
              <label>H1 Arabic<input dir="rtl" value={form.seoH1Ar} onChange={(event) => setField({ seoH1Ar: event.target.value })} /></label>
            </div>
            <label>Meta description<textarea rows="3" value={form.seoDescription} onChange={(event) => setField({ seoDescription: event.target.value })} /></label>
            <label>Meta keywords<input value={form.seoKeywords} onChange={(event) => setField({ seoKeywords: event.target.value })} /></label>
            <div className="mini-grid">
              <label>Sold by<input value={form.soldBy} onChange={(event) => setField({ soldBy: event.target.value })} /></label>
              <label>Delivered by<input value={form.deliveredBy} onChange={(event) => setField({ deliveredBy: event.target.value })} /></label>
            </div>
            <label>Payment info<input value={form.paymentInfo} onChange={(event) => setField({ paymentInfo: event.target.value })} /></label>
          </div>
        ) : null}

        {section === 'shipping' ? (
          <div className="edit-section">
            <div className="mini-grid">
              <label>HS code<input value={form.hsCode} onChange={(event) => setField({ hsCode: event.target.value })} /></label>
              <label>Origin country<input value={form.originCountry} onChange={(event) => setField({ originCountry: event.target.value })} /></label>
            </div>
            <div className="mini-grid">
              <label>Weight kg<input type="number" step="0.01" value={form.shippingWeightKg} onChange={(event) => setField({ shippingWeightKg: event.target.value })} /></label>
              <label>Length cm<input type="number" step="0.01" value={form.lengthCm} onChange={(event) => setField({ lengthCm: event.target.value })} /></label>
            </div>
            <div className="mini-grid">
              <label>Width cm<input type="number" step="0.01" value={form.widthCm} onChange={(event) => setField({ widthCm: event.target.value })} /></label>
              <label>Height cm<input type="number" step="0.01" value={form.heightCm} onChange={(event) => setField({ heightCm: event.target.value })} /></label>
            </div>
            <label>Custom shipping charge<input type="number" step="0.01" value={form.customShippingCharge} onChange={(event) => setField({ customShippingCharge: event.target.value })} /></label>
            <div className="edit-shipping">
              {COUNTRIES.map(([code, label]) => (
                <div key={code} className="mini-grid">
                  <label>{label} charge<input type="number" step="0.01" value={form.customShippingCharges[code] ?? ''} onChange={(event) => setField({ customShippingCharges: { ...form.customShippingCharges, [code]: event.target.value } })} /></label>
                  <label>{label} days<input value={form.customShippingDays[code] ?? ''} onChange={(event) => setField({ customShippingDays: { ...form.customShippingDays, [code]: event.target.value } })} /></label>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {section === 'variants' ? (
          <div className="edit-section">
            {form.variants.length ? form.variants.map((variant, index) => (
              <div key={`${variant.sku}-${index}`} className="edit-variant">
                <label>Variant SKU<input value={variant.sku} onChange={(event) => {
                  const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, sku: event.target.value } : item);
                  setField({ variants });
                }} /></label>
                <div className="mini-grid">
                  <label>Sale price<input type="number" step="0.01" value={variant.price} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, price: event.target.value } : item);
                    setField({ variants });
                  }} /></label>
                  <label>Regular price<input type="number" step="0.01" value={variant.AED} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, AED: event.target.value } : item);
                    setField({ variants });
                  }} /></label>
                </div>
                <label>Stock<input type="number" value={variant.stock} onChange={(event) => {
                  const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, stock: event.target.value } : item);
                  setField({ variants });
                }} /></label>
                <small>{Object.entries(variant.options || {}).map(([key, value]) => `${key}: ${value}`).join(' · ') || variant.title || 'Variant'}</small>
              </div>
            )) : <p className="muted">This product has no variants.</p>}
            {form.bulkPricing.length ? form.bulkPricing.map((pack, index) => (
              <div key={`${pack.qty}-${index}`} className="edit-variant">
                <label>Pack label<input value={pack.label} onChange={(event) => {
                  const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item);
                  setField({ bulkPricing });
                }} /></label>
                <div className="mini-grid">
                  <label>Qty<input type="number" value={pack.qty} onChange={(event) => {
                    const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, qty: event.target.value } : item);
                    setField({ bulkPricing });
                  }} /></label>
                  <label>Sale price<input type="number" step="0.01" value={pack.price} onChange={(event) => {
                    const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, price: event.target.value } : item);
                    setField({ bulkPricing });
                  }} /></label>
                </div>
                <label>Regular price<input type="number" step="0.01" value={pack.AED} onChange={(event) => {
                  const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, AED: event.target.value } : item);
                  setField({ bulkPricing });
                }} /></label>
              </div>
            )) : null}
          </div>
        ) : null}

        <div className="row-actions edit-popup-actions">
          <button className="btn" type="submit" disabled={saving || loading}>
            {saving ? 'Saving…' : target === 'both' ? 'Update both stores' : `Update ${STORE_NAMES[target] || 'store'}`}
          </button>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
