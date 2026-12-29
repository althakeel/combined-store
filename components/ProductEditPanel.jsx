'use client';

import { useEffect, useRef, useState } from 'react';
import APlusEditor from '@/components/APlusEditor';
import { useCanEdit } from '@/components/Access';
import BundleEditor, { isPack, selectionOf } from '@/components/BundleEditor';
import DropDown, { MultiDropDown } from '@/components/DropDown';
import MediaGallery from '@/components/MediaGallery';
import SpecRows from '@/components/SpecRows';
import { money } from '@/lib/format';

const STORE_NAMES = { store1920: 'Store1920', hamody: 'Hamody' };
const SECTIONS = [
  ['basics', 'Basics'],
  ['media', 'Media'],
  ['pricing', 'Pricing'],
  ['description', 'Description'],
  ['specs', 'Specs'],
  ['aplus', 'A+ Content'],
  ['seo', 'SEO'],
  ['shipping', 'Shipping'],
  ['variants', 'Variants'],
  ['bundle', 'Bundle'],
];
const ARABIC_OF = Object.fromEntries([
  ['name', 'name'],
  ['brand', 'brand'],
  ['shortDescription', 'description'],
  ['shortDescription2', 'description'],
  ['aboutThisItemTitle', 'title'],
  ['description', 'description'],
  ['descriptionTabTitle', 'title'],
  ['specificationTabTitle', 'title'],
  ['specTableTitle', 'title'],
  ['specTableRowsText', 'specs'],
  ['seoH1', 'name'],
].map(([key, kind]) => [key, { key, kind, arabic: key.endsWith('Text') ? key.replace(/Text$/, 'ArText') : `${key}Ar` }]));
const DESCRIPTION_KEYS = ['shortDescription', 'shortDescription2', 'aboutThisItemTitle', 'description', 'descriptionTabTitle', 'specificationTabTitle'];
const COUNTRIES = [
  ['AE', 'UAE'],
  ['SA', 'Saudi Arabia'],
  ['QA', 'Qatar'],
  ['KW', 'Kuwait'],
  ['OM', 'Oman'],
  ['BH', 'Bahrain'],
];

function isMediaFile(file) {
  const type = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  return type.startsWith('image/') || type.startsWith('video/') || /\.(png|jpe?g|webp|gif|mp4|webm|mov)$/i.test(name);
}

function namedMediaFile(file, index) {
  if (file?.name) return file;
  const type = String(file?.type || 'image/png');
  const ext = type.includes('jpeg') ? 'jpg' : type.split('/')[1] || 'png';
  return new File([file], `pasted-image-${index + 1}.${ext}`, { type });
}

function clipboardMediaFiles(clipboardData) {
  const files = [];
  const items = clipboardData?.items ? Array.from(clipboardData.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file && isMediaFile(file)) files.push(namedMediaFile(file, files.length));
  }
  if (!files.length && clipboardData?.files?.length) {
    Array.from(clipboardData.files).filter(isMediaFile).forEach((file, index) => {
      files.push(namedMediaFile(file, index));
    });
  }
  return files;
}

function plainText(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<\/t[hd]>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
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

function slugifyValue(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function matchCategorySlugs(suggestedNames, categoryOptions) {
  const suggestions = (Array.isArray(suggestedNames) ? suggestedNames : [])
    .map((name) => String(name || '').trim().toLowerCase())
    .filter(Boolean);
  if (!suggestions.length) return [];
  const scored = (Array.isArray(categoryOptions) ? categoryOptions : [])
    .map((category) => {
      const name = String(category?.name || '').trim().toLowerCase();
      const slug = String(category?.slug || '').trim();
      if (!name || !slug) return null;
      let score = 0;
      suggestions.forEach((suggestion) => {
        if (suggestion === name) score += 100;
        else if (name.includes(suggestion) || suggestion.includes(name)) score += 70;
        else {
          const overlap = suggestion.split(/\s+/).filter(Boolean).filter((token) => name.split(/\s+/).includes(token)).length;
          score += overlap * 20;
        }
      });
      return score > 0 ? { slug, score } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);
  return Array.from(new Set(scored.map((item) => item.slug))).slice(0, 3);
}

function categoryParents(options) {
  const byId = new Map(options.map((item) => [item.id, item]));
  const parents = new Map();
  for (const item of options) {
    if (!item.slug) continue;
    const chain = [];
    const seen = new Set([item.id]);
    let parent = byId.get(item.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      if (parent.slug) chain.push(parent.slug);
      parent = byId.get(parent.parentId);
    }
    parents.set(item.slug, chain);
  }
  return parents;
}

function withParents(slugs, parents, allowed) {
  const out = [...new Set(slugs)];
  for (const slug of slugs) {
    for (const parent of parents.get(slug) || []) {
      if (allowed.has(parent) && !out.includes(parent)) out.push(parent);
    }
  }
  return out;
}

function nextCategories(current, next, parents, allowed) {
  const ancestors = (slug) => parents.get(slug) || [];
  const removed = current.filter((slug) => !next.includes(slug));
  let result = next.filter((slug) => !removed.some((gone) => ancestors(slug).includes(gone)));
  for (const gone of removed) {
    for (const parent of ancestors(gone)) {
      const siblings = result.some((slug) => slug !== parent && ancestors(slug).includes(parent));
      if (siblings) break;
      result = result.filter((slug) => slug !== parent);
    }
  }
  return withParents(result, parents, allowed);
}

function joinUnique(current, incoming) {
  const existing = String(current || '').split(',').map((item) => item.trim()).filter(Boolean);
  const next = Array.isArray(incoming) ? incoming.map((item) => String(item || '').trim()).filter(Boolean) : [];
  return Array.from(new Set([...existing, ...next])).join(', ');
}

function arabicPrice(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return '';
  return new Intl.NumberFormat('ar-AE', { style: 'currency', currency: 'AED' }).format(numeric);
}

function hasArabic(product) {
  return Boolean(String(product?.nameAr || product?.shortDescriptionAr || product?.descriptionAr || '').trim());
}

function emptyProductForm() {
  const form = formFromProduct(null);
  form.published = true;
  form.inStock = true;
  form.stockQuantity = '0';
  form.soldCount = '0';
  return form;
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
    loadedSku: product?.sku || '',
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
    enableFBT: Boolean(product?.enableFBT && product?.fbtProducts?.length),
    fbtProducts: Array.isArray(product?.fbtProducts) ? product.fbtProducts : [],
    fbtPricingMode: product?.fbtPricingMode || 'none',
    fbtBundlePrice: product?.fbtBundlePrice === '' || product?.fbtBundlePrice == null ? '' : String(product.fbtBundlePrice),
    fbtBundleDiscount: product?.fbtBundleDiscount === '' || product?.fbtBundleDiscount == null ? '' : String(product.fbtBundleDiscount),
    fbtSyncMainPrice: Boolean(product?.fbtSyncMainPrice),
  };
}

function syncPackSkus(form) {
  const sku = String(form.sku || '').trim();
  const before = String(form.loadedSku || '').trim();
  if (!sku) return form.variants;
  return form.variants.map((variant) => {
    if (!isPack(variant)) return variant;
    const current = String(variant.sku || '').trim();
    if (!current || (before && before !== sku && current === before)) return { ...variant, sku };
    return variant;
  });
}

function followImageSlots(form, images) {
  return form.variants.map((variant) => {
    const slot = Number(variant?.options?.imageSlot);
    if (!(slot > 0)) return variant;
    const options = { ...variant.options };
    const source = form.images[slot - 1];
    let next = options.image ? images.indexOf(options.image) : -1;
    if (next < 0 && source != null) next = images.indexOf(source);
    if (next >= 0) options.imageSlot = typeof variant.options.imageSlot === 'number' ? next + 1 : String(next + 1);
    else {
      delete options.imageSlot;
      delete options.image;
    }
    return { ...variant, options };
  });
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
    variants: syncPackSkus(form),
    bulkPricing: form.variants.some((variant) => variant?.options?.bundleQty != null && variant.options.bundleQty !== '')
      ? form.variants
        .filter((variant) => variant?.options?.bundleQty != null && variant.options.bundleQty !== '')
        .map((variant) => ({
          qty: variant.options.bundleQty,
          price: variant.price,
          AED: variant.AED,
          label: variant.options?.bundleTitle || variant.title || '',
          tag: variant.options?.tag || '',
        }))
      : form.bulkPricing,
    enableFBT: form.enableFBT,
    fbtProducts: form.fbtProducts,
    fbtPricingMode: form.fbtPricingMode,
    fbtBundlePrice: form.fbtBundlePrice,
    fbtBundleDiscount: form.fbtBundleDiscount,
    fbtSyncMainPrice: form.fbtSyncMainPrice,
  };
}


export default function ProductEditPanel({ listings, create = false, onClose, onSaved }) {
  const editable = useCanEdit();
  const listingKey = (listings || []).map((item) => `${item.storeId}:${item.productId}`).join('|');
  const [details, setDetails] = useState({});
  const [source, setSource] = useState('store1920');
  const [target, setTarget] = useState('both');
  const [form, setForm] = useState(() => (create ? emptyProductForm() : formFromProduct(null)));
  const [section, setSection] = useState('basics');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const scrollRef = useRef(null);
  const loadRef = useRef(0);
  const [translating, setTranslating] = useState({});
  const [translateNote, setTranslateNote] = useState({});
  const [error, setError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiStatus, setAiStatus] = useState('');

  useEffect(() => {
    let ignore = false;
    const available = (listings || []).filter((item) => item?.storeId && item?.productId);
    loadRef.current += 1;
    setTranslating({});
    setTranslateNote({});
    async function load() {
      setLoading(true);
      setError('');
      if (create) {
        const response = await fetch('/api/product?options=1');
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (ignore) return;
        if (!response.ok) {
          setError(payload.error || 'Could not load categories');
          setLoading(false);
          return;
        }
        setDetails(payload);
        setSource('store1920');
        setTarget('both');
        setForm(emptyProductForm());
        setSection('basics');
        setLoading(false);
        return;
      }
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
  }, [listingKey, create]);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [section]);

  function setField(patch) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function loadFrom(storeId) {
    if (!details[storeId] || storeId === source) return;
    loadRef.current += 1;
    setTranslating({});
    setTranslateNote({});
    setError('');
    setSource(storeId);
    setForm(formFromProduct(details[storeId]));
  }

  async function translate(keys, batch = '') {
    const fields = keys.map((key) => ARABIC_OF[key]).filter((field) => String(form[field.key] || '').trim());
    const ids = batch ? [batch, ...fields.map((field) => field.arabic)] : keys.map((key) => ARABIC_OF[key].arabic);
    if (!fields.length) {
      setTranslateNote((notes) => ({ ...notes, [ids[0]]: 'Enter the English text first.' }));
      return;
    }
    const token = loadRef.current;
    const busy = Object.fromEntries(ids.map((id) => [id, true]));
    setTranslating((current) => ({ ...current, ...busy }));
    setTranslateNote((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, ''])) }));
    const body = Object.fromEntries(fields.map((field) => {
      let text = form[field.key];
      if (field.kind === 'description' && form[`${field.key}Html`] != null) {
        text = keepHtml(form[field.key], form[`${field.key}Plain`], form[`${field.key}Html`]) || text;
      }
      if (field.kind === 'specs') text = rowsToText(textToRows(text));
      return [field.arabic, { text, kind: field.kind }];
    }));
    let failure = '';
    let translations = null;
    try {
      const response = await fetch('/api/translate-arabic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: body }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      const payload = await response.json().catch(() => ({}));
      if (response.ok && payload.translations) translations = payload.translations;
      else failure = payload.error || 'Could not translate to Arabic';
    } catch {
      failure = 'Could not reach the translator. Try again.';
    }
    if (token !== loadRef.current) return;
    setTranslating((current) => {
      const next = { ...current };
      ids.forEach((id) => delete next[id]);
      return next;
    });
    if (!translations) {
      setTranslateNote((notes) => ({ ...notes, [ids[0]]: failure }));
      return;
    }
    const patch = {};
    for (const field of fields) {
      const value = translations[field.arabic];
      if (!value) continue;
      if (field.kind === 'description') {
        const plain = plainText(value);
        patch[field.arabic] = plain;
        patch[`${field.arabic}Plain`] = plain;
        patch[`${field.arabic}Html`] = value;
      } else {
        patch[field.arabic] = value;
      }
    }
    setField(patch);
  }

  function translateButton(key) {
    const field = ARABIC_OF[key];
    const busy = Boolean(translating[field.arabic]);
    return (
      <button type="button" className="pe-translate" disabled={loading || saving || busy} aria-busy={busy} onClick={() => translate([key])}>
        {busy ? 'Translating…' : 'Translate to Arabic'}
      </button>
    );
  }

  function noteFor(id) {
    return translateNote[id] ? <p className="pe-bad pe-note" role="alert">{translateNote[id]}</p> : null;
  }

  function textInput(key, { rows, placeholder, rtl, props } = {}) {
    const shared = {
      value: form[key] ?? '',
      placeholder,
      dir: rtl ? 'rtl' : undefined,
      lang: rtl ? 'ar' : undefined,
      onChange: (event) => setField({ [key]: event.target.value }),
      ...props,
    };
    return rows ? <textarea rows={rows} {...shared} /> : <input {...shared} />;
  }

  function field(key, label, options = {}) {
    return (
      <label className={`pe-field${options.wide ? ' wide' : ''}`}>
        <span>{label}{options.required ? <em className="pe-req">*</em> : null}{options.count ? <small className={String(form[key] || '').length > options.count ? 'over' : ''}>{String(form[key] || '').length}/{options.count}</small> : null}</span>
        {textInput(key, options)}
      </label>
    );
  }

  function pair(key, label, options = {}) {
    const { arabic, kind } = ARABIC_OF[key];
    const inputId = `pe-${key}`;
    return (
      <div className="pe-pair" key={key}>
        <div className="pe-pair-head">
          <label htmlFor={inputId}><span>{label}{options.required ? <em className="pe-req">*</em> : null}</span></label>
          <span className="pe-lang" lang="ar">العربية</span>
          {translateButton(key)}
        </div>
        <div className="pe-pair-body">
          {kind === 'specs' ? (
            <>
              <SpecRows value={form[key]} editable={editable} onChange={(value) => setField({ [key]: value })} />
              <SpecRows rtl value={form[arabic]} editable={editable} onChange={(value) => setField({ [arabic]: value })} />
            </>
          ) : (
            <>
              {textInput(key, { ...options, props: { id: inputId, ...options.props } })}
              {textInput(arabic, {
                rows: options.rows,
                rtl: true,
                placeholder: 'بالعربية',
                props: { 'aria-label': `${label} (Arabic)` },
              })}
            </>
          )}
        </div>
        {noteFor(arabic)}
      </div>
    );
  }

  function check(key, label) {
    return <label className={`check pe-check${form[key] ? ' on' : ''}`} key={key}><input type="checkbox" checked={Boolean(form[key])} onChange={(event) => setField({ [key]: event.target.checked })} /> {label}</label>;
  }

  function setPrice(key, arabicKey, value) {
    setForm((current) => {
      const linked = !current[arabicKey] || current[arabicKey] === arabicPrice(current[key]);
      return { ...current, [key]: value, ...(linked && (current[arabicKey] || create) ? { [arabicKey]: arabicPrice(value) } : {}) };
    });
  }

  function pricePair(key, arabicKey, label, required) {
    const formatted = arabicPrice(form[key]);
    const stale = formatted && form[arabicKey] && form[arabicKey] !== formatted;
    return (
      <div className="pe-pair">
        <div className="pe-pair-head">
          <label htmlFor={`pe-${key}`}><span>{label} (AED){required ? <em className="pe-req">*</em> : null}</span></label>
          <span className="pe-lang" lang="ar">العربية</span>
          <button type="button" className="pe-translate" onClick={() => {
            if (!formatted) {
              setTranslateNote((notes) => ({ ...notes, [arabicKey]: `Enter the ${label.toLowerCase()} first.` }));
              return;
            }
            setTranslateNote((notes) => ({ ...notes, [arabicKey]: '' }));
            setField({ [arabicKey]: formatted });
          }}>Translate to Arabic</button>
        </div>
        <div className="pe-pair-body">
          <input id={`pe-${key}`} type="number" min="0" step="any" value={form[key]} onChange={(event) => setPrice(key, arabicKey, event.target.value)} />
          <input dir="rtl" lang="ar" aria-label={`${label} (Arabic)`} placeholder="بالعربية" value={form[arabicKey]} onChange={(event) => setField({ [arabicKey]: event.target.value })} />
        </div>
        {noteFor(arabicKey) || (stale ? <p className="pe-hint">Arabic price differs from {formatted}.</p> : null)}
      </div>
    );
  }

  async function runAutofill() {
    const gallery = (form.imageUrls || []).filter((url) => String(url || '').trim());
    const imageUrls = [...new Set((gallery.length ? gallery : form.images || [])
      .map((url) => String(url || '').trim())
      .filter((url) => /^https?:\/\//i.test(url) && !/\.(mp4|webm|mov|m4v|avi)(\?|#|$)/i.test(url)))];
    if (!imageUrls.length) {
      setError('Upload at least one product image before AI auto-fill.');
      setSection('media');
      return;
    }
    const count = Math.min(imageUrls.length, 12);
    setAiLoading(true);
    setAiStatus(count === 1 ? 'AI is reading the product image…' : `AI is reading ${count} product images…`);
    setError('');
    const response = await fetch('/api/product/ai-autofill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageUrls,
        additionalContext: aiNote,
        includeArabic: true,
        categoryNames: categoryOptions.map((item) => item.name).filter(Boolean),
      }),
    }).catch(() => null);
    if (!response) {
      setAiLoading(false);
      setAiStatus('');
      setError('Could not reach AI auto-fill. Try again.');
      return;
    }
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    const payload = await response.json().catch(() => ({}));
    setAiLoading(false);
    if (!response.ok) {
      setAiStatus('');
      setError(payload.error || 'AI auto-fill failed');
      return;
    }
    const descriptionHtml = payload.description || form.descriptionHtml;
    const descriptionArHtml = payload.descriptionAr || form.descriptionArHtml;
    const matched = withParents(matchCategorySlugs(payload.suggestedCategories, categoryOptions), parentsBySlug, allowedSlugs);
    setForm((prev) => ({
      ...prev,
      name: payload.name || prev.name,
      nameAr: payload.nameAr || prev.nameAr,
      brand: payload.brand || prev.brand,
      brandAr: payload.brandAr || prev.brandAr,
      slug: prev.slug || slugifyValue(payload.name),
      shortDescription: payload.shortDescription || prev.shortDescription,
      shortDescriptionPlain: payload.shortDescription || prev.shortDescriptionPlain,
      shortDescriptionHtml: payload.shortDescription || prev.shortDescriptionHtml,
      shortDescriptionAr: payload.shortDescriptionAr || prev.shortDescriptionAr,
      shortDescriptionArPlain: payload.shortDescriptionAr || prev.shortDescriptionArPlain,
      shortDescriptionArHtml: payload.shortDescriptionAr || prev.shortDescriptionArHtml,
      shortDescription2: payload.shortDescription2 || prev.shortDescription2,
      shortDescription2Plain: payload.shortDescription2 || prev.shortDescription2Plain,
      shortDescription2Html: payload.shortDescription2 || prev.shortDescription2Html,
      shortDescription2Ar: payload.shortDescription2Ar || prev.shortDescription2Ar,
      shortDescription2ArPlain: payload.shortDescription2Ar || prev.shortDescription2ArPlain,
      shortDescription2ArHtml: payload.shortDescription2Ar || prev.shortDescription2ArHtml,
      description: plainText(descriptionHtml) || prev.description,
      descriptionPlain: plainText(descriptionHtml) || prev.descriptionPlain,
      descriptionHtml,
      descriptionAr: plainText(descriptionArHtml) || prev.descriptionAr,
      descriptionArPlain: plainText(descriptionArHtml) || prev.descriptionArPlain,
      descriptionArHtml,
      specTableEnabled: payload.specTableEnabled || prev.specTableEnabled,
      specTableTitle: payload.specTableTitle || prev.specTableTitle,
      specTableTitleAr: payload.specTableTitleAr || prev.specTableTitleAr,
      specTableRowsText: payload.specTableRows?.length ? rowsToText(payload.specTableRows) : prev.specTableRowsText,
      specTableRowsArText: payload.specTableRowsAr?.length ? rowsToText(payload.specTableRowsAr) : prev.specTableRowsArText,
      tags: joinUnique(prev.tags, payload.tags),
      badges: joinUnique(prev.badges, payload.badges),
      seoTitle: payload.seoTitle || prev.seoTitle,
      seoH1: payload.name || prev.seoH1,
      seoH1Ar: payload.nameAr || prev.seoH1Ar,
      seoDescription: payload.seoDescription || prev.seoDescription,
      seoKeywords: joinUnique(prev.seoKeywords, payload.seoKeywords),
      deliveredBy: payload.deliveredBy || prev.deliveredBy,
      soldBy: payload.soldBy || prev.soldBy,
      paymentInfo: payload.paymentInfo || prev.paymentInfo,
      priceAr: prev.priceAr || arabicPrice(prev.price),
      AEDAr: prev.AEDAr || arabicPrice(prev.compareAt),
      categorySlugs: matched.length ? matched : prev.categorySlugs,
    }));
    setSection('basics');
    const used = payload.imageCount || count;
    setAiStatus(`Auto-filled from ${used} ${used === 1 ? 'image' : 'images'} with ${payload.provider === 'openai' ? 'OpenAI' : 'Gemini AI'}. Review the details, then save. SKU, price, and stock were left unchanged.`);
  }

  function chooseTarget(next) {
    setTarget(next);
    if (!create) return;
    if (form.images.length) return;
    setSource(next === 'hamody' ? 'hamody' : 'store1920');
  }

  async function addImages(fileList) {
    if (!editable) return;
    const files = Array.from(fileList || []).filter(isMediaFile).map(namedMediaFile);
    if (!files.length) {
      setError('Choose image or video files.');
      return;
    }
    setUploading(true);
    setError('');
    try {
      for (const file of files) {
        const body = new FormData();
        body.append('storeId', source);
        body.append('file', file);
        const response = await fetch('/api/upload', { method: 'POST', body });
        if (response.status === 401) {
          window.location.href = '/login';
          return;
        }
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.url) throw new Error(payload.error || 'Could not upload image');
        setForm((current) => ({ ...current, images: [...current.images, payload.url], imageUrls: [...current.imageUrls, payload.displayUrl || payload.url] }));
      }
    } catch (uploadError) {
      setError(uploadError?.message || 'Could not upload image');
    } finally {
      setUploading(false);
      setDragOver(false);
    }
  }

  useEffect(() => {
    if (section !== 'media') return undefined;
    function onPaste(event) {
      const files = clipboardMediaFiles(event.clipboardData);
      if (!files.length) return;
      const target = event.target;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (typing && event.clipboardData?.types?.includes('text/plain')) return;
      event.preventDefault();
      addImages(files);
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [section, form.images, form.imageUrls, source, loading, saving, uploading]);

  const optionStore = create && target !== 'both' ? target : source;
  const storeCategoryOptions = details[optionStore]?.categoryOptions || [];
  const hamodySlugs = new Set((details.hamody?.categoryOptions || []).map((item) => item.slug).filter(Boolean));
  const categoryOptions = create && target === 'both'
    ? (details.store1920?.categoryOptions || []).filter((item) => item.slug && hamodySlugs.has(item.slug))
    : storeCategoryOptions;
  const treeOptions = create && target === 'both' ? (details.store1920?.categoryOptions || []) : storeCategoryOptions;
  const parentsBySlug = categoryParents(treeOptions);
  const allowedSlugs = new Set(categoryOptions.map((item) => item.slug).filter(Boolean));
  const categoryNames = new Map(treeOptions.map((item) => [item.slug, item.name]));
  const selectedCategories = withParents(form?.categorySlugs || [], parentsBySlug, allowedSlugs);
  const supplierOptions = create && target === 'both'
    ? [...new Set([...(details.store1920?.supplierOptions || []), ...(details.hamody?.supplierOptions || [])])].sort((a, b) => a.localeCompare(b))
    : (details[optionStore]?.supplierOptions || []);

  function invalid(message, where) {
    setError(message);
    setSection(where);
  }

  async function save(event) {
    event.preventDefault();
    if (!form.name.trim()) return invalid('Product name is required.', 'basics');
    const packs = form.variants.filter(isPack);
    if (packs.some((variant) => !(Number(variant.price) > 0))) return invalid('Enter a price for every bundle pack.', 'bundle');
    const seen = new Set();
    for (const variant of packs) {
      const key = `${Number(variant.options.bundleQty)}|${selectionOf(variant.options)}`;
      if (seen.has(key)) return invalid('Two bundle packs have the same quantity.', 'bundle');
      seen.add(key);
    }
    if (form.enableFBT) {
      if (!form.fbtProducts.length) return invalid('Add at least one bought-together product, or turn it off.', 'bundle');
      if (form.fbtPricingMode === 'fixed' && !(Number(form.fbtBundlePrice) > 0)) return invalid('Enter a total price for the bundle.', 'bundle');
      if (form.fbtPricingMode === 'percent' && !(Number(form.fbtBundleDiscount) > 0 && Number(form.fbtBundleDiscount) <= 100)) return invalid('Enter a bundle discount between 1 and 100%.', 'bundle');
    }
    if (create) {
      if (!form.sku.trim()) return invalid('SKU is required.', 'basics');
      if (!form.categorySlugs.length) return invalid('Choose at least one category.', 'basics');
      if (!(Number(form.price) > 0)) return invalid('Enter a sale price.', 'pricing');
      if (!form.images.length) return invalid('Add at least one product image.', 'media');
      const stores = target === 'both' ? ['store1920', 'hamody'] : [target];
      setSaving(true);
      setError('');
      const response = await fetch('/api/product/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stores,
          sourceStoreId: source,
          applyStoreSpecific: true,
          ...payloadFromForm(form),
        }),
      }).catch(() => null);
      const payload = response ? await response.json().catch(() => ({})) : {};
      setSaving(false);
      if (!response?.ok) {
        setError(payload.error || 'Could not add product');
        return;
      }
      const names = stores.map((storeId) => STORE_NAMES[storeId]).join(' and ');
      onSaved?.(`Added ${payload.product?.name || 'product'} to ${names}.`, payload);
      return;
    }
    const available = (listings || []).filter((item) => item?.storeId && item?.productId && details[item.storeId]);
    const targets = target === 'both' ? available : available.filter((item) => item.storeId === target);
    if (!targets.length) {
      setError('Choose a store to save.');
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
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => ({})) : {};
    setSaving(false);
    if (!response?.ok) {
      setError(payload.error || 'Could not save product');
      return;
    }
    const names = targets.map((item) => STORE_NAMES[item.storeId]).join(' and ');
    onSaved?.(`Saved ${payload.product?.name || 'product'} on ${names}.`, payload);
  }

  const image = form.imageUrls[0] || details[source]?.image || '';
  const listed = ['store1920', 'hamody'].filter((storeId) => create || details[storeId]?.id);
  const bothListed = Boolean(details.store1920?.id && details.hamody?.id);
  const pricesDiffer = details.store1920 && details.hamody && Number(details.store1920.price) !== Number(details.hamody.price);
  const arabicDiffer = details.store1920 && details.hamody && String(details.store1920.nameAr || '') !== String(details.hamody.nameAr || '');
  const price = Number(form.price) || 0;
  const regular = Number(form.compareAt) || 0;
  const cost = Number(form.costPrice) || 0;
  const packCount = form.variants.filter(isPack).length || form.bulkPricing.length;
  const missingArabic = Object.values(ARABIC_OF).filter((item) => String(form[item.key] || '').trim() && !String(form[item.arabic] || '').trim());
  const sectionStatus = {
    media: form.images.length || '',
    variants: form.variants.length || '',
    bundle: packCount || (form.enableFBT ? form.fbtProducts.length : ''),
  };
  const requiredMissing = create ? {
    basics: !form.name.trim() || !form.sku.trim() || !form.categorySlugs.length,
    media: !form.images.length,
    pricing: !(price > 0),
  } : { basics: !form.name.trim() };
  const sectionIndex = SECTIONS.findIndex(([id]) => id === section);
  const title = create ? 'Add product' : editable ? 'Edit product' : 'View product';
  const updateVariant = (index, patch) => setForm((current) => ({ ...current, variants: current.variants.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const numberProps = { type: 'number', step: 'any', min: '0' };

  return (
    <div className="edit-popup pe-popup">
      <form
        className={`panel edit-panel edit-panel-full pe${editable ? '' : ' read-only'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-product-title"
        noValidate
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target.tagName === 'INPUT' && event.target.type !== 'checkbox') event.preventDefault();
        }}
        onSubmit={editable ? save : (event) => event.preventDefault()}
      >
        <header className="pe-head">
          {image ? <img src={image} alt="" /> : <div className="pe-photo" />}
          <div className="pe-head-text">
            <h2 id="edit-product-title">{title}{form.sku ? <span>{form.sku}</span> : null}</h2>
            <p title={form.name}>{form.name || (create ? 'Fill in the basics, add photos and set a price.' : 'No product name')}</p>
          </div>
          {editable ? <button type="button" className={`btn ghost pe-ai-toggle${aiOpen ? ' active' : ''}`} aria-expanded={aiOpen} onClick={() => {
            setAiOpen((open) => !open);
            scrollRef.current?.scrollTo?.({ top: 0 });
          }}>✦ AI Auto Fill</button> : null}
          <button type="button" className="pe-icon pe-close" aria-label="Close" disabled={saving} onClick={onClose}>×</button>
        </header>

        <div className="pe-body">
          <aside className="pe-side">
            {!create && !loading ? (
              <div className="pe-stores">
                <span className="pe-side-label">Showing details from</span>
                {['store1920', 'hamody'].map((storeId) => (details[storeId]?.id ? (
                  <button key={storeId} type="button" className={`pe-store${source === storeId ? ' active' : ''}`} aria-pressed={source === storeId} onClick={() => loadFrom(storeId)} title={`Load ${STORE_NAMES[storeId]} details`}>
                    <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                    <b>{money(details[storeId].price)}</b>
                    <small>Stock {details[storeId].stockQuantity}{hasArabic(details[storeId]) ? '' : ' · No Arabic'}</small>
                  </button>
                ) : (
                  <div key={storeId} className="pe-store missing"><span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span><small>Not listed</small></div>
                )))}
              </div>
            ) : null}
            <nav className="pe-nav" aria-label="Product sections">
              {SECTIONS.map(([id, label]) => (
                <button key={id} type="button" className={section === id ? 'active' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => { setSection(id); setError(''); }}>
                  <span>{label}</span>
                  {!loading && requiredMissing[id] ? <i className="pe-dot" title="Required" /> : sectionStatus[id] ? <small>{sectionStatus[id]}</small> : null}
                </button>
              ))}
            </nav>
          </aside>

          <div className="pe-main" ref={scrollRef}>
            {loading ? <p className="pe-loading">{create ? 'Loading categories…' : 'Loading product details…'}</p> : null}
            {!loading && editable && aiOpen ? (
              <div className="pe-ai">
                <div className="pe-ai-text">
                  <b>AI Auto Fill</b>
                  <p>Reads up to 12 product images and fills English and Arabic details. SKU, price and stock stay as they are.</p>
                </div>
                <textarea rows="2" aria-label="Notes for AI" value={aiNote} disabled={aiLoading} onChange={(event) => setAiNote(event.target.value)} placeholder="Optional notes: material, warranty, package contents…" />
                <div className="pe-inline">
                  <button className="btn" type="button" disabled={loading || saving || uploading || aiLoading} onClick={runAutofill}>
                    {aiLoading ? 'Auto filling…' : 'Auto Fill With AI'}
                  </button>
                  {!form.images.length ? <button type="button" className="pe-link" onClick={() => setSection('media')}>Add photos first</button> : <span className="pe-hint">{Math.min(form.images.length, 12)} of {form.images.length} images will be used</span>}
                </div>
              </div>
            ) : null}
            {aiStatus ? <p className={`pe-status${aiLoading ? ' busy' : ''}`} role="status">{aiStatus}</p> : null}

            {!loading && !create && bothListed && section === 'basics' && arabicDiffer ? <p className="pe-warn">The two stores have different Arabic names. Choose the store to load on the left.</p> : null}

            {!loading ? (
            <fieldset className="edit-fields" disabled={!editable}>
            {section === 'basics' ? (
              <div className="edit-section">
                {editable && missingArabic.length ? (
                  <div className="pe-banner">
                    <span>{missingArabic.length} {missingArabic.length === 1 ? 'field has' : 'fields have'} no Arabic yet.</span>
                    <button type="button" className="pe-translate" disabled={Boolean(translating.missing)} onClick={() => translate(missingArabic.map((item) => item.key), 'missing')}>
                      {translating.missing ? 'Translating…' : 'Translate missing fields'}
                    </button>
                    {noteFor('missing')}
                  </div>
                ) : null}
                <div className="pe-card">
                  <h3>Product</h3>
                  {pair('name', 'Product name', { rows: 2, required: true, placeholder: 'Enter the product name' })}
                  {pair('brand', 'Brand')}
                  <div className="pe-field">
                    <span>Categories{create ? <em className="pe-req">*</em> : null}</span>
                    <MultiDropDown
                      ariaLabel="Categories"
                      placeholder="Choose categories"
                      values={selectedCategories}
                      onChange={(categorySlugs) => setField({ categorySlugs: nextCategories(selectedCategories, categorySlugs, parentsBySlug, allowedSlugs) })}
                      options={categoryOptions.filter((item) => item.slug).map((item) => {
                        const path = [...(parentsBySlug.get(item.slug) || [])].reverse().map((slug) => categoryNames.get(slug)).join(' › ');
                        return {
                          value: item.slug,
                          label: item.name,
                          hint: [path ? `In ${path}` : '', item.nameAr || ''].filter(Boolean).join(' · '),
                        };
                      })}
                    />
                    <p className="pe-hint">{create && target === 'both' ? 'Showing categories that exist on both stores. ' : ''}Parent categories are added automatically.</p>
                  </div>
                </div>

                <div className="pe-card">
                  <h3>Identifiers & stock</h3>
                  <div className="pe-grid three">
                    {field('sku', 'SKU', { required: create })}
                    {field('barcode', 'Supplier barcode')}
                    <label className="pe-field"><span>Supplier</span>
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
                    {field('stockQuantity', 'Stock', { props: { type: 'number', min: '0' } })}
                    {field('soldCount', 'Units sold', { props: { type: 'number', min: '0' } })}
                    <label className="pe-field"><span>Slug</span>
                      <input value={form.slug} placeholder="Generated from the name" onChange={(event) => setField({ slug: event.target.value })} />
                    </label>
                  </div>
                </div>

                <div className="pe-card">
                  <h3>Availability & options</h3>
                  <div className="pe-checks">
                    {check('published', 'Online')}
                    {check('inStock', 'In stock')}
                    {check('fastDelivery', 'Fast delivery')}
                    {check('freeShippingEligible', 'Free shipping')}
                    {check('allowReturn', 'Return 7 days')}
                    {check('allowReplacement', 'Replace 7 days')}
                    {check('priceHistoryEnabled', 'Price history')}
                    {check('codDisabledOutsideUae', 'No COD outside UAE')}
                    {check('useProductsPath', 'Use /products/ URL')}
                  </div>
                </div>
              </div>
            ) : null}

            {section === 'media' ? (
              <div className="edit-section">
                <div
                  className={`pe-card${dragOver ? ' over' : ''}`}
                  onDragOver={(event) => { if (editable && event.dataTransfer?.types?.includes('Files')) { event.preventDefault(); setDragOver(true); } }}
                  onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false); }}
                  onDrop={(event) => {
                    if (!event.dataTransfer?.types?.includes('Files')) return;
                    event.preventDefault();
                    setDragOver(false);
                    if (!loading && !saving && !uploading) addImages(event.dataTransfer.files);
                  }}
                >
                  <div className="pe-card-head">
                    <div>
                      <h3>Product images{create ? <em className="pe-req">*</em> : null}</h3>
                      <p>{form.images.length > 1 && editable ? 'Drag an image to change its order. The first image is the cover.' : 'The first image is used as the cover.'}</p>
                    </div>
                    {editable ? <button type="button" className="btn ghost tiny" disabled={saving || uploading} onClick={() => fileInputRef.current?.click()}>{uploading ? 'Uploading…' : '+ Add images'}</button> : null}
                  </div>
                  <MediaGallery ratio={form.imageAspectRatio} images={form.images} urls={form.imageUrls} editable={editable} onChange={(next) => setForm((current) => ({ ...current, ...next, variants: followImageSlots(current, next.images) }))} />
                  <input
                    ref={fileInputRef}
                    className="pe-hidden-file"
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    tabIndex={-1}
                    aria-hidden="true"
                    disabled={loading || saving || uploading}
                    onChange={(event) => {
                      addImages(event.target.files);
                      event.target.value = '';
                    }}
                  />
                  {editable ? (
                    <div
                      className={`image-drop${form.images.length ? ' compact' : ''} ${dragOver ? 'over' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => { if (!saving && !uploading) fileInputRef.current?.click(); }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          if (!saving && !uploading) fileInputRef.current?.click();
                        }
                      }}
                    >
                      <strong>{uploading ? 'Uploading images…' : 'Upload product images'}</strong>
                      <span>Click to browse, drop files here, or paste with Ctrl+V.</span>
                    </div>
                  ) : !form.images.length ? <p className="muted">No product images.</p> : null}
                  {create && target === 'both' ? <p className="pe-hint">The same pictures are added to both stores.</p> : null}
                  {!create && target === 'both' ? <p className="pe-hint">Images and slug apply only to {STORE_NAMES[source]}. Other details are saved to both stores.</p> : null}
                </div>
                <div className="pe-card">
                  <h3>Display</h3>
                  <div className="pe-field">
                    <span>Image aspect ratio</span>
                    <div className="pe-segment" role="group" aria-label="Image aspect ratio">
                      {['1:1', '4:5', '3:4', '16:9'].map((ratio) => (
                        <button key={ratio} type="button" className={form.imageAspectRatio === ratio ? 'active' : ''} aria-pressed={form.imageAspectRatio === ratio} onClick={() => setField({ imageAspectRatio: ratio })}>{ratio}</button>
                      ))}
                    </div>
                  </div>
                  <div className="pe-inline">
                    {check('cardVideoPreviewEnabled', 'Delay video on product cards')}
                    {form.cardVideoPreviewEnabled ? (
                      <label className="pe-inline-field">Delay
                        <input type="number" min="0" value={form.cardVideoPreviewDelaySec} onChange={(event) => setField({ cardVideoPreviewDelaySec: event.target.value })} />
                        seconds
                      </label>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {section === 'pricing' ? (
              <div className="edit-section">
                {!create && pricesDiffer && target === 'both' ? <p className="pe-warn">The stores currently have different prices. Saving to both stores sets these prices on each.</p> : null}
                <div className="pe-card">
                  <div className="pe-card-head">
                    <div>
                      <h3>Pricing</h3>
                      <p>Sale price is what customers pay. Regular price is shown crossed out.</p>
                    </div>
                    <button type="button" className="btn ghost tiny" disabled={!(price > 0 || regular > 0)} onClick={() => setField({ priceAr: arabicPrice(form.price) || form.priceAr, AEDAr: arabicPrice(form.compareAt) || form.AEDAr })}>Translate all prices</button>
                  </div>
                  {pricePair('price', 'priceAr', 'Sale price', create)}
                  {pricePair('compareAt', 'AEDAr', 'Regular price')}
                  <div className="pe-grid">
                    {field('costPrice', 'Product cost (AED)', { props: numberProps })}
                    <div className="pe-metrics">
                      <div><small>Discount shown</small><b>{regular > price && price > 0 ? `${Math.round((1 - price / regular) * 100)}%` : '—'}</b></div>
                      <div><small>Profit per item</small><b className={cost > 0 && price - cost < 0 ? 'pe-bad' : ''}>{cost > 0 && price > 0 ? money(price - cost) : '—'}</b></div>
                      <div><small>Margin</small><b>{cost > 0 && price > 0 ? `${Math.round(((price - cost) / price) * 100)}%` : '—'}</b></div>
                    </div>
                  </div>
                </div>
                {packCount ? (
                  <div className="pe-banner">
                    <span>This product also has {packCount} multi-buy {packCount === 1 ? 'pack' : 'packs'} with their own prices.</span>
                    <button type="button" className="pe-link" onClick={() => setSection('bundle')}>Edit packs</button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {section === 'description' ? (
              <div className="edit-section">
                <div className="pe-card">
                  <div className="pe-card-head">
                    <div>
                      <h3>Description</h3>
                      <p>English on the left, Arabic on the right.</p>
                    </div>
                    <button type="button" className="btn ghost tiny" disabled={Boolean(translating.description) || saving} onClick={() => translate(DESCRIPTION_KEYS, 'description')}>
                      {translating.description ? 'Translating…' : 'Translate all to Arabic'}
                    </button>
                  </div>
                  {noteFor('description')}
                  {pair('shortDescription', 'Short description', { rows: 4 })}
                  {pair('shortDescription2', 'Second short description', { rows: 3 })}
                  {pair('aboutThisItemTitle', 'About this item title', { placeholder: 'About this item' })}
                  {pair('description', 'Full description', { rows: 10 })}
                  {form.descriptionHtml && form.description === form.descriptionPlain && /<(img|table|ul|ol|h\d|strong|b)\b/i.test(form.descriptionHtml) ? (
                    <p className="pe-hint">The formatted version of this description is kept unless you edit the text here. Translation keeps the formatting.</p>
                  ) : null}
                </div>
                <div className="pe-card">
                  <h3>Tab names</h3>
                  {pair('descriptionTabTitle', 'Description tab', { placeholder: 'Description' })}
                  {pair('specificationTabTitle', 'Specification tab', { placeholder: 'Specification' })}
                </div>
              </div>
            ) : null}

            {section === 'specs' ? (
              <div className="edit-section">
                <div className="pe-card">
                  <div className="pe-card-head">
                    <div>
                      <h3>Specifications</h3>
                      <p>Shown as a table on the product page.</p>
                    </div>
                    {check('specTableEnabled', 'Show table')}
                  </div>
                  {form.specTableEnabled ? (
                    <>
                      {pair('specTableTitle', 'Table title', { placeholder: 'Specifications' })}
                      {pair('specTableRowsText', 'Rows')}
                    </>
                  ) : <p className="pe-hint">The specification table is hidden.</p>}
                </div>
              </div>
            ) : null}

            {section === 'aplus' ? (
              <APlusEditor storeId={source} form={form} setField={setField} bothStores={!create && target === 'both'} />
            ) : null}

            {section === 'seo' ? (
              <div className="edit-section">
                <div className="pe-card">
                  <h3>Search listing</h3>
                  <div className="pe-seo-preview">
                    <small>{slugifyValue(form.slug || form.name) || 'product'}</small>
                    <b>{form.seoTitle || form.name || 'Meta title'}</b>
                    <p>{form.seoDescription || 'Meta description appears here.'}</p>
                  </div>
                  {field('seoTitle', 'Meta title', { count: 60 })}
                  {field('seoDescription', 'Meta description', { rows: 3, count: 160 })}
                  {field('seoKeywords', 'Meta keywords', { placeholder: 'keyword one, keyword two' })}
                  {pair('seoH1', 'H1 heading', { rows: 2 })}
                </div>
                <div className="pe-card">
                  <h3>Tags & selling details</h3>
                  <div className="pe-grid">
                    {field('tags', 'Tags', { placeholder: 'tag one, tag two' })}
                    {field('badges', 'Product badges', { placeholder: 'New, Sale' })}
                    {field('soldBy', 'Sold by')}
                    {field('deliveredBy', 'Delivered by')}
                    {field('paymentInfo', 'Payment info', { wide: true })}
                  </div>
                </div>
              </div>
            ) : null}

            {section === 'shipping' ? (
              <div className="edit-section">
                <div className="pe-card">
                  <h3>Package</h3>
                  <div className="pe-grid four">
                    {field('shippingWeightKg', 'Weight (kg)', { props: numberProps })}
                    {field('lengthCm', 'Length (cm)', { props: numberProps })}
                    {field('widthCm', 'Width (cm)', { props: numberProps })}
                    {field('heightCm', 'Height (cm)', { props: numberProps })}
                  </div>
                  <div className="pe-grid three">
                    {field('hsCode', 'HS code')}
                    {field('originCountry', 'Origin country')}
                    {field('customShippingCharge', 'Custom shipping charge', { props: numberProps })}
                  </div>
                </div>
                <div className="pe-card">
                  <h3>Shipping by country</h3>
                  <div className="pe-ship">
                    <span /><b>Charge</b><b>Days</b>
                    {COUNTRIES.map(([code, label]) => (
                      <div key={code} className="pe-ship-row">
                        <span>{label}</span>
                        <input aria-label={`${label} charge`} type="number" step="any" min="0" value={form.customShippingCharges[code] ?? ''} onChange={(event) => setField({ customShippingCharges: { ...form.customShippingCharges, [code]: event.target.value } })} />
                        <input aria-label={`${label} days`} value={form.customShippingDays[code] ?? ''} onChange={(event) => setField({ customShippingDays: { ...form.customShippingDays, [code]: event.target.value } })} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {section === 'variants' ? (
              <div className="edit-section">
                <div className="pe-card">
                  <h3>Variants</h3>
                  {form.variants.length ? (
                    <div className="pe-variants">
                      <div className="pe-variant head"><span>Variant</span><span>SKU</span><span>Sale price</span><span>Regular price</span><span>Stock</span></div>
                      {form.variants.map((variant, index) => (
                        <div className="pe-variant" key={index}>
                          <b>{[selectionOf(variant.options), isPack(variant) ? (variant.options.bundleTitle || `${variant.options.bundleQty} pcs`) : ''].filter(Boolean).join(' · ') || variant.title || `Variant ${index + 1}`}</b>
                          <input aria-label="Variant SKU" value={variant.sku} placeholder={isPack(variant) ? form.sku : undefined} onChange={(event) => updateVariant(index, { sku: event.target.value })} />
                          <input aria-label="Variant sale price" type="number" step="any" min="0" value={variant.price} onChange={(event) => updateVariant(index, { price: event.target.value })} />
                          <input aria-label="Variant regular price" type="number" step="any" min="0" value={variant.AED} onChange={(event) => updateVariant(index, { AED: event.target.value })} />
                          <input aria-label="Variant stock" type="number" min="0" value={variant.stock} onChange={(event) => updateVariant(index, { stock: event.target.value })} />
                        </div>
                      ))}
                    </div>
                  ) : <p className="pe-hint">This product has no variants.</p>}
                </div>
              </div>
            ) : null}

            {section === 'bundle' ? (
              <BundleEditor
                form={form}
                setForm={setForm}
                storeId={source}
                storeName={STORE_NAMES[source]}
                productId={details[source]?.id || ''}
                onError={setError}
              />
            ) : null}
            </fieldset>
            ) : null}

            {!loading && sectionIndex < SECTIONS.length - 1 ? (
              <div className="pe-next">
                {sectionIndex > 0 ? <button type="button" className="pe-link" onClick={() => setSection(SECTIONS[sectionIndex - 1][0])}>← {SECTIONS[sectionIndex - 1][1]}</button> : <span />}
                <button type="button" className="pe-link" onClick={() => setSection(SECTIONS[sectionIndex + 1][0])}>Next: {SECTIONS[sectionIndex + 1][1]} →</button>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="pe-foot">
          {editable && !loading ? (
            <div className="pe-target">
              <span>{create ? 'Add to' : 'Save to'}</span>
              <div className="pe-segment" role="group" aria-label={create ? 'Add to' : 'Save to'}>
                {listed.length > 1 ? <button type="button" className={target === 'both' ? 'active' : ''} aria-pressed={target === 'both'} onClick={() => chooseTarget('both')}>Both stores</button> : null}
                {listed.map((storeId) => <button key={storeId} type="button" className={target === storeId ? 'active' : ''} aria-pressed={target === storeId} onClick={() => chooseTarget(storeId)}>{STORE_NAMES[storeId]}</button>)}
              </div>
            </div>
          ) : null}
          {error ? <p className="error pe-error" role="alert">{error}</p> : null}
          <div className="pe-actions">
            <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>{editable ? 'Cancel' : 'Close'}</button>
            {editable ? <button className="btn" type="submit" disabled={saving || loading || uploading}>
              {saving
                ? (create ? 'Adding…' : 'Saving…')
                : create
                  ? (target === 'both' ? 'Add to both stores' : `Add to ${STORE_NAMES[target] || 'store'}`)
                  : (target === 'both' ? 'Update both stores' : `Update ${STORE_NAMES[target] || 'store'}`)}
            </button> : null}
          </div>
        </footer>
      </form>
    </div>
  );
}
