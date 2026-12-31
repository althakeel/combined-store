'use client';

import { useEffect, useRef, useState } from 'react';
import APlusEditor from '@/components/APlusEditor';
import { useCanEdit } from '@/components/Access';
import BundleEditor, { isPack, selectionOf } from '@/components/BundleEditor';
import DropDown, { MultiDropDown } from '@/components/DropDown';
import MediaGallery from '@/components/MediaGallery';
import SpecRows from '@/components/SpecRows';
import { money } from '@/lib/format';
import {
  collectArabicFields,
  formArabicSource,
  formPatchFromTranslations,
  translateBatches,
} from '@/lib/productArabicFields';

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
  const [storeForms, setStoreForms] = useState({});
  const [section, setSection] = useState('basics');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const uploadStoreRef = useRef('store1920');
  const scrollRef = useRef(null);
  const loadRef = useRef(0);
  const [translating, setTranslating] = useState({});
  const [translateNote, setTranslateNote] = useState({});
  const [error, setError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiStatus, setAiStatus] = useState('');
  const [arOpen, setArOpen] = useState(false);
  const [arOnlyMissing, setArOnlyMissing] = useState(true);
  const [arLoading, setArLoading] = useState(false);
  const [arStatus, setArStatus] = useState('');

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
      setStoreForms({
        store1920: next.store1920 ? formFromProduct(next.store1920) : null,
        hamody: next.hamody ? formFromProduct(next.hamody) : null,
      });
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

  function editingBoth() {
    return !create && target === 'both' && details.store1920?.id && details.hamody?.id;
  }

  function formFor(storeId = source) {
    return editingBoth() && storeForms[storeId] ? storeForms[storeId] : form;
  }

  function patchForm(storeId, patch) {
    const apply = (current) => (typeof patch === 'function' ? patch(current) : { ...current, ...patch });
    if (editingBoth()) {
      setStoreForms((current) => ({ ...current, [storeId]: apply(current[storeId] || form) }));
      return;
    }
    setForm((current) => {
      const next = apply(current);
      setStoreForms((forms) => (forms[source] ? { ...forms, [source]: next } : forms));
      return next;
    });
  }

  function setField(patch, storeId = source) {
    patchForm(storeId, patch);
  }

  function loadFrom(storeId) {
    if (!details[storeId]) return;
    loadRef.current += 1;
    setTranslating({});
    setTranslateNote({});
    setError('');
    setSource(storeId);
    setForm(storeForms[storeId] || formFromProduct(details[storeId]));
  }

  async function translate(keys, batch = '', storeId = source) {
    const current = formFor(storeId);
    const fields = keys.map((key) => ARABIC_OF[key]).filter((field) => String(current[field.key] || '').trim());
    const ids = batch ? [batch, ...fields.map((field) => field.arabic)] : keys.map((key) => ARABIC_OF[key].arabic);
    if (!fields.length) {
      setTranslateNote((notes) => ({ ...notes, [noteId(storeId, ids[0])]: 'Enter the English text first.' }));
      return;
    }
    const token = loadRef.current;
    const busy = Object.fromEntries(ids.map((id) => [noteId(storeId, id), true]));
    setTranslating((currentBusy) => ({ ...currentBusy, ...busy }));
    setTranslateNote((notes) => ({ ...notes, ...Object.fromEntries(ids.map((id) => [noteId(storeId, id), ''])) }));
    const body = Object.fromEntries(fields.map((field) => {
      let text = current[field.key];
      if (field.kind === 'description' && current[`${field.key}Html`] != null) {
        text = keepHtml(current[field.key], current[`${field.key}Plain`], current[`${field.key}Html`]) || text;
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
    setTranslating((currentBusy) => {
      const next = { ...currentBusy };
      ids.forEach((id) => delete next[noteId(storeId, id)]);
      return next;
    });
    if (!translations) {
      setTranslateNote((notes) => ({ ...notes, [noteId(storeId, ids[0])]: failure }));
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
    patchForm(storeId, patch);
  }

  async function translateFormStore(storeId) {
    const sourceForm = formArabicSource(formFor(storeId));
    const fields = collectArabicFields(sourceForm, { onlyMissing: arOnlyMissing });
    const translations = {};
    for (const batch of translateBatches(fields)) {
      const response = await fetch('/api/translate-arabic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: batch }),
      });
      if (response.status === 401) {
        window.location.href = '/login';
        return { ok: false, redirected: true };
      }
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.translations) {
        return { ok: false, error: payload.error || 'Could not translate to Arabic' };
      }
      Object.assign(translations, payload.translations);
    }
    const patch = formPatchFromTranslations(translations, sourceForm, { onlyMissing: arOnlyMissing });
    if (!Object.keys(patch).length) return { ok: true, filled: false };
    patchForm(storeId, patch);
    return { ok: true, filled: true };
  }

  async function runFullTranslate() {
    if (arLoading || loading || saving) return;
    const stores = editingBoth()
      ? ['store1920', 'hamody'].filter((storeId) => details[storeId]?.id)
      : [source];
    const token = loadRef.current;
    setArLoading(true);
    setArStatus(stores.length > 1 ? 'Translating both stores to Arabic…' : 'Translating this product to Arabic…');
    setError('');
    let filled = 0;
    let failure = '';
    try {
      for (const storeId of stores) {
        const result = await translateFormStore(storeId);
        if (result.redirected) return;
        if (!result.ok) {
          failure = result.error;
          break;
        }
        if (result.filled) filled += 1;
      }
    } catch {
      failure = 'Could not reach the translator. Try again.';
    }
    if (token !== loadRef.current) return;
    setArLoading(false);
    if (failure) {
      setArStatus('');
      setError(failure);
      return;
    }
    if (!filled) {
      setArStatus(arOnlyMissing
        ? 'Arabic is already filled. Choose Replace it with a new translation if you want to replace it.'
        : 'There is no English text to translate yet.');
      return;
    }
    setArStatus(stores.length > 1
      ? 'Arabic is filled for both stores. Review it, then click Update both stores.'
      : 'Arabic is filled. Review it, then click Update.');
  }

  function noteId(storeId, id) {
    return editingBoth() ? `${storeId}:${id}` : id;
  }

  function translateButton(key, storeId = source) {
    const field = ARABIC_OF[key];
    const busy = Boolean(translating[noteId(storeId, field.arabic)]);
    return (
      <button type="button" className="pe-translate" disabled={loading || saving || busy} aria-busy={busy} onClick={() => translate([key], '', storeId)}>
        {busy ? 'Translating…' : 'Translate to Arabic'}
      </button>
    );
  }

  function noteFor(id, storeId = source) {
    const key = noteId(storeId, id);
    return translateNote[key] ? <p className="pe-bad pe-note" role="alert">{translateNote[key]}</p> : null;
  }

  function textInput(key, { rows, placeholder, rtl, props } = {}, storeId = source) {
    const current = formFor(storeId);
    const shared = {
      value: current[key] ?? '',
      placeholder,
      dir: rtl ? 'rtl' : undefined,
      lang: rtl ? 'ar' : undefined,
      onChange: (event) => patchForm(storeId, { [key]: event.target.value }),
      ...props,
    };
    return rows ? <textarea rows={rows} {...shared} /> : <input {...shared} />;
  }

  function field(key, label, options = {}, storeId = source) {
    const current = formFor(storeId);
    return (
      <label className={`pe-field${options.wide ? ' wide' : ''}`}>
        <span>{label}{options.required ? <em className="pe-req">*</em> : null}{options.count ? <small className={String(current[key] || '').length > options.count ? 'over' : ''}>{String(current[key] || '').length}/{options.count}</small> : null}</span>
        {textInput(key, options, storeId)}
      </label>
    );
  }

  function pair(key, label, options = {}, storeId = source) {
    const current = formFor(storeId);
    const { arabic, kind } = ARABIC_OF[key];
    const inputId = `pe-${storeId}-${key}`;
    return (
      <div className="pe-pair" key={`${storeId}-${key}`}>
        <div className="pe-pair-head">
          <label htmlFor={inputId}><span>{label}{options.required ? <em className="pe-req">*</em> : null}</span></label>
          <span className="pe-lang" lang="ar">العربية</span>
          {translateButton(key, storeId)}
        </div>
        <div className="pe-pair-body">
          {kind === 'specs' ? (
            <>
              <SpecRows value={current[key]} editable={editable} onChange={(value) => patchForm(storeId, { [key]: value })} />
              <SpecRows rtl value={current[arabic]} editable={editable} onChange={(value) => patchForm(storeId, { [arabic]: value })} />
            </>
          ) : (
            <>
              {textInput(key, { ...options, props: { id: inputId, ...options.props } }, storeId)}
              {textInput(arabic, {
                rows: options.rows,
                rtl: true,
                placeholder: 'بالعربية',
                props: { 'aria-label': `${label} (Arabic)` },
              }, storeId)}
            </>
          )}
        </div>
        {noteFor(arabic, storeId)}
      </div>
    );
  }

  function check(key, label, storeId = source) {
    const current = formFor(storeId);
    return <label className={`check pe-check${current[key] ? ' on' : ''}`} key={`${storeId}-${key}`}><input type="checkbox" checked={Boolean(current[key])} onChange={(event) => patchForm(storeId, { [key]: event.target.checked })} /> {label}</label>;
  }

  function setPrice(key, arabicKey, value, storeId = source) {
    patchForm(storeId, (current) => {
      const linked = !current[arabicKey] || current[arabicKey] === arabicPrice(current[key]);
      return { ...current, [key]: value, ...(linked && (current[arabicKey] || create) ? { [arabicKey]: arabicPrice(value) } : {}) };
    });
  }

  function pricePair(key, arabicKey, label, required, storeId = source) {
    const current = formFor(storeId);
    const formatted = arabicPrice(current[key]);
    const stale = formatted && current[arabicKey] && current[arabicKey] !== formatted;
    return (
      <div className="pe-pair">
        <div className="pe-pair-head">
          <label htmlFor={`pe-${storeId}-${key}`}><span>{label} (AED){required ? <em className="pe-req">*</em> : null}</span></label>
          <span className="pe-lang" lang="ar">العربية</span>
          <button type="button" className="pe-translate" onClick={() => {
            if (!formatted) {
              setTranslateNote((notes) => ({ ...notes, [noteId(storeId, arabicKey)]: `Enter the ${label.toLowerCase()} first.` }));
              return;
            }
            setTranslateNote((notes) => ({ ...notes, [noteId(storeId, arabicKey)]: '' }));
            patchForm(storeId, { [arabicKey]: formatted });
          }}>Translate to Arabic</button>
        </div>
        <div className="pe-pair-body">
          <input id={`pe-${storeId}-${key}`} type="number" min="0" step="any" value={current[key]} onChange={(event) => setPrice(key, arabicKey, event.target.value, storeId)} />
          <input dir="rtl" lang="ar" aria-label={`${label} (Arabic)`} placeholder="بالعربية" value={current[arabicKey]} onChange={(event) => patchForm(storeId, { [arabicKey]: event.target.value })} />
        </div>
        {noteFor(arabicKey, storeId) || (stale ? <p className="pe-hint">Arabic price differs from {formatted}.</p> : null)}
      </div>
    );
  }

  async function runAutofill() {
    const imageForm = editingBoth() ? (formFor('store1920').images.length ? formFor('store1920') : formFor('hamody')) : form;
    const gallery = (imageForm.imageUrls || []).filter((url) => String(url || '').trim());
    const imageUrls = [...new Set((gallery.length ? gallery : imageForm.images || [])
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
    const applyAutofill = (prev) => ({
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
    });
    if (editingBoth()) {
      setStoreForms((current) => ({
        store1920: applyAutofill(current.store1920 || form),
        hamody: applyAutofill(current.hamody || form),
      }));
    } else {
      setForm(applyAutofill);
      setStoreForms((current) => (current[source] ? { ...current, [source]: applyAutofill(current[source]) } : current));
    }
    setSection('basics');
    const used = payload.imageCount || count;
    setAiStatus(`Auto-filled from ${used} ${used === 1 ? 'image' : 'images'} with ${payload.provider === 'openai' ? 'OpenAI' : 'Gemini AI'}. Review the details, then save. SKU, price, and stock were left unchanged.`);
  }

  function chooseTarget(next) {
    if (create) {
      setTarget(next);
      if (form.images.length) return;
      setSource(next === 'hamody' ? 'hamody' : 'store1920');
      return;
    }
    if (next === 'both') {
      setStoreForms((current) => ({ ...current, [source]: current[source] || form }));
      setTarget('both');
      return;
    }
    if (editingBoth()) setStoreForms((current) => ({ ...current, [source]: current[source] || form }));
    setTarget(next);
    loadFrom(next);
  }

  async function addImages(fileList, storeId = uploadStoreRef.current || source) {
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
        const targets = editingBoth() && !storeId ? ['store1920', 'hamody'] : [storeId || source];
        for (const targetStore of targets) {
          const body = new FormData();
          body.append('storeId', targetStore);
          body.append('file', file);
          const response = await fetch('/api/upload', { method: 'POST', body });
          if (response.status === 401) {
            window.location.href = '/login';
            return;
          }
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.url) throw new Error(payload.error || 'Could not upload image');
          patchForm(targetStore, (current) => ({ ...current, images: [...current.images, payload.url], imageUrls: [...current.imageUrls, payload.displayUrl || payload.url] }));
        }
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
      addImages(files, editingBoth() ? '' : source);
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
    const formsToCheck = editingBoth() ? [formFor('store1920'), formFor('hamody')] : [form];
    for (const current of formsToCheck) {
      if (!current.name.trim()) return invalid('Product name is required.', 'basics');
      const packs = current.variants.filter(isPack);
      if (packs.some((variant) => !(Number(variant.price) > 0))) return invalid('Enter a price for every bundle pack.', 'bundle');
      const seen = new Set();
      for (const variant of packs) {
        const key = `${Number(variant.options.bundleQty)}|${selectionOf(variant.options)}`;
        if (seen.has(key)) return invalid('Two bundle packs have the same quantity.', 'bundle');
        seen.add(key);
      }
      if (current.enableFBT) {
        if (!current.fbtProducts.length) return invalid('Add at least one bought-together product, or turn it off.', 'bundle');
        if (current.fbtPricingMode === 'fixed' && !(Number(current.fbtBundlePrice) > 0)) return invalid('Enter a total price for the bundle.', 'bundle');
        if (current.fbtPricingMode === 'percent' && !(Number(current.fbtBundleDiscount) > 0 && Number(current.fbtBundleDiscount) <= 100)) return invalid('Enter a bundle discount between 1 and 100%.', 'bundle');
      }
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
      body: JSON.stringify(editingBoth() ? {
        targets: targets.map((item) => ({
          storeId: item.storeId,
          productId: item.productId,
          patch: {
            sourceStoreId: item.storeId,
            applyStoreSpecific: true,
            ...payloadFromForm(formFor(item.storeId)),
          },
        })),
      } : {
        targets: targets.map((item) => ({ storeId: item.storeId, productId: item.productId })),
        sourceStoreId: source,
        applyStoreSpecific: true,
        ...payloadFromForm(formFor(target)),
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
  const updateVariant = (storeId, index, patch) => patchForm(storeId, (current) => ({ ...current, variants: current.variants.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  const numberProps = { type: 'number', step: 'any', min: '0' };

  function renderStoreEditor(storeId) {
    const current = formFor(storeId);
    const storeCategories = create ? categoryOptions : (details[storeId]?.categoryOptions || categoryOptions);
    const storeParents = categoryParents(storeCategories);
    const storeAllowed = new Set(storeCategories.map((item) => item.slug).filter(Boolean));
    const storeNames = new Map(storeCategories.map((item) => [item.slug, item.name]));
    const storeSelected = withParents(current.categorySlugs || [], storeParents, storeAllowed);
    const storeSuppliers = create ? supplierOptions : (details[storeId]?.supplierOptions || supplierOptions);
    const storeMissingArabic = Object.values(ARABIC_OF).filter((item) => String(current[item.key] || '').trim() && !String(current[item.arabic] || '').trim());
    const storePrice = Number(current.price) || 0;
    const storeRegular = Number(current.compareAt) || 0;
    const storeCost = Number(current.costPrice) || 0;
    const storePacks = current.variants.filter(isPack).length || current.bulkPricing.length;

    return (
      <>
        {section === 'basics' ? (
          <div className="edit-section">
            {editable && storeMissingArabic.length ? (
              <div className="pe-banner">
                <span>{storeMissingArabic.length} {storeMissingArabic.length === 1 ? 'field has' : 'fields have'} no Arabic yet.</span>
                <button type="button" className="pe-translate" disabled={Boolean(translating[noteId(storeId, 'missing')])} onClick={() => translate(storeMissingArabic.map((item) => item.key), 'missing', storeId)}>
                  {translating[noteId(storeId, 'missing')] ? 'Translating…' : 'Translate missing fields'}
                </button>
                {noteFor('missing', storeId)}
              </div>
            ) : null}
            <div className="pe-card">
              <h3>Product</h3>
              {pair('name', 'Product name', { rows: 2, required: true, placeholder: 'Enter the product name' }, storeId)}
              {pair('brand', 'Brand', {}, storeId)}
              <div className="pe-field">
                <span>Categories{create ? <em className="pe-req">*</em> : null}</span>
                <MultiDropDown
                  ariaLabel={`${STORE_NAMES[storeId] || 'Store'} categories`}
                  placeholder="Choose categories"
                  values={storeSelected}
                  onChange={(categorySlugs) => patchForm(storeId, { categorySlugs: nextCategories(storeSelected, categorySlugs, storeParents, storeAllowed) })}
                  options={storeCategories.filter((item) => item.slug).map((item) => {
                    const path = [...(storeParents.get(item.slug) || [])].reverse().map((slug) => storeNames.get(slug)).join(' › ');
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
                {field('sku', 'SKU', { required: create }, storeId)}
                {field('barcode', 'Supplier barcode', {}, storeId)}
                <label className="pe-field"><span>Supplier</span>
                  <DropDown
                    ariaLabel={`${STORE_NAMES[storeId] || 'Store'} supplier`}
                    searchable
                    value={current.supplierName}
                    onChange={(supplierName) => patchForm(storeId, { supplierName })}
                    options={[
                      { value: '', label: 'No supplier' },
                      ...storeSuppliers.map((name) => ({ value: name, label: name })),
                      ...(current.supplierName && !storeSuppliers.includes(current.supplierName)
                        ? [{ value: current.supplierName, label: current.supplierName }]
                        : []),
                    ]}
                  />
                </label>
                {field('stockQuantity', 'Stock', { props: { type: 'number', min: '0' } }, storeId)}
                {field('soldCount', 'Units sold', { props: { type: 'number', min: '0' } }, storeId)}
                <label className="pe-field"><span>Slug</span>
                  <input value={current.slug} placeholder="Generated from the name" onChange={(event) => patchForm(storeId, { slug: event.target.value })} />
                </label>
              </div>
            </div>

            <div className="pe-card">
              <h3>Availability & options</h3>
              <div className="pe-checks">
                {check('published', 'Online', storeId)}
                {check('inStock', 'In stock', storeId)}
                {check('fastDelivery', 'Fast delivery', storeId)}
                {check('freeShippingEligible', 'Free shipping', storeId)}
                {check('allowReturn', 'Return 7 days', storeId)}
                {check('allowReplacement', 'Replace 7 days', storeId)}
                {check('priceHistoryEnabled', 'Price history', storeId)}
                {check('codDisabledOutsideUae', 'No COD outside UAE', storeId)}
                {check('useProductsPath', 'Use /products/ URL', storeId)}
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
                if (!loading && !saving && !uploading) addImages(event.dataTransfer.files, storeId);
              }}
            >
              <div className="pe-card-head">
                <div>
                  <h3>Product images{create ? <em className="pe-req">*</em> : null}</h3>
                  <p>{current.images.length > 1 && editable ? 'Drag an image to change its order. The first image is the cover.' : 'The first image is used as the cover.'}</p>
                </div>
                {editable ? <button type="button" className="btn ghost tiny" disabled={saving || uploading} onClick={() => { uploadStoreRef.current = storeId; fileInputRef.current?.click(); }}>{uploading ? 'Uploading…' : '+ Add images'}</button> : null}
              </div>
              <MediaGallery ratio={current.imageAspectRatio} images={current.images} urls={current.imageUrls} editable={editable} onChange={(next) => patchForm(storeId, (formState) => ({ ...formState, ...next, variants: followImageSlots(formState, next.images) }))} />
              {editable ? (
                <div
                  className={`image-drop${current.images.length ? ' compact' : ''} ${dragOver ? 'over' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => { if (!saving && !uploading) { uploadStoreRef.current = storeId; fileInputRef.current?.click(); } }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      if (!saving && !uploading) { uploadStoreRef.current = storeId; fileInputRef.current?.click(); }
                    }
                  }}
                >
                  <strong>{uploading ? 'Uploading images…' : 'Upload product images'}</strong>
                  <span>Click to browse, drop files here, or paste with Ctrl+V.</span>
                </div>
              ) : !current.images.length ? <p className="muted">No product images.</p> : null}
              {!create ? <p className="pe-hint">Images are saved to {STORE_NAMES[editingBoth() ? storeId : target] || STORE_NAMES[storeId]}.</p> : null}
            </div>
            <div className="pe-card">
              <h3>Display</h3>
              <div className="pe-field">
                <span>Image aspect ratio</span>
                <div className="pe-segment" role="group" aria-label={`${STORE_NAMES[storeId] || 'Store'} image aspect ratio`}>
                  {['1:1', '4:5', '3:4', '16:9'].map((ratio) => (
                    <button key={ratio} type="button" className={current.imageAspectRatio === ratio ? 'active' : ''} aria-pressed={current.imageAspectRatio === ratio} onClick={() => patchForm(storeId, { imageAspectRatio: ratio })}>{ratio}</button>
                  ))}
                </div>
              </div>
              <div className="pe-inline">
                {check('cardVideoPreviewEnabled', 'Delay video on product cards', storeId)}
                {current.cardVideoPreviewEnabled ? (
                  <label className="pe-inline-field">Delay
                    <input type="number" min="0" value={current.cardVideoPreviewDelaySec} onChange={(event) => patchForm(storeId, { cardVideoPreviewDelaySec: event.target.value })} />
                    seconds
                  </label>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        {section === 'pricing' ? (
          <div className="edit-section">
            <div className="pe-card">
              <div className="pe-card-head">
                <div>
                  <h3>Pricing</h3>
                  <p>Sale price is what customers pay. Regular price is shown crossed out.</p>
                </div>
                <button type="button" className="btn ghost tiny" disabled={!(storePrice > 0 || storeRegular > 0)} onClick={() => patchForm(storeId, { priceAr: arabicPrice(current.price) || current.priceAr, AEDAr: arabicPrice(current.compareAt) || current.AEDAr })}>Translate all prices</button>
              </div>
              {pricePair('price', 'priceAr', 'Sale price', create, storeId)}
              {pricePair('compareAt', 'AEDAr', 'Regular price', false, storeId)}
              <div className="pe-grid">
                {field('costPrice', 'Product cost (AED)', { props: numberProps }, storeId)}
                <div className="pe-metrics">
                  <div><small>Discount shown</small><b>{storeRegular > storePrice && storePrice > 0 ? `${Math.round((1 - storePrice / storeRegular) * 100)}%` : '—'}</b></div>
                  <div><small>Profit per item</small><b className={storeCost > 0 && storePrice - storeCost < 0 ? 'pe-bad' : ''}>{storeCost > 0 && storePrice > 0 ? money(storePrice - storeCost) : '—'}</b></div>
                  <div><small>Margin</small><b>{storeCost > 0 && storePrice > 0 ? `${Math.round(((storePrice - storeCost) / storePrice) * 100)}%` : '—'}</b></div>
                </div>
              </div>
            </div>
            {storePacks ? (
              <div className="pe-banner">
                <span>This product also has {storePacks} multi-buy {storePacks === 1 ? 'pack' : 'packs'} with their own prices.</span>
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
                <button type="button" className="btn ghost tiny" disabled={Boolean(translating[noteId(storeId, 'description')]) || saving} onClick={() => translate(DESCRIPTION_KEYS, 'description', storeId)}>
                  {translating[noteId(storeId, 'description')] ? 'Translating…' : 'Translate all to Arabic'}
                </button>
              </div>
              {noteFor('description', storeId)}
              {pair('shortDescription', 'Short description', { rows: 4 }, storeId)}
              {pair('shortDescription2', 'Second short description', { rows: 3 }, storeId)}
              {pair('aboutThisItemTitle', 'About this item title', { placeholder: 'About this item' }, storeId)}
              {pair('description', 'Full description', { rows: 10 }, storeId)}
              {current.descriptionHtml && current.description === current.descriptionPlain && /<(img|table|ul|ol|h\d|strong|b)\b/i.test(current.descriptionHtml) ? (
                <p className="pe-hint">The formatted version of this description is kept unless you edit the text here. Translation keeps the formatting.</p>
              ) : null}
            </div>
            <div className="pe-card">
              <h3>Tab names</h3>
              {pair('descriptionTabTitle', 'Description tab', { placeholder: 'Description' }, storeId)}
              {pair('specificationTabTitle', 'Specification tab', { placeholder: 'Specification' }, storeId)}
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
                {check('specTableEnabled', 'Show table', storeId)}
              </div>
              {current.specTableEnabled ? (
                <>
                  {pair('specTableTitle', 'Table title', { placeholder: 'Specifications' }, storeId)}
                  {pair('specTableRowsText', 'Rows', {}, storeId)}
                </>
              ) : <p className="pe-hint">The specification table is hidden.</p>}
            </div>
          </div>
        ) : null}

        {section === 'aplus' ? (
          <APlusEditor storeId={storeId} form={current} setField={(patch) => patchForm(storeId, patch)} bothStores={false} />
        ) : null}

        {section === 'seo' ? (
          <div className="edit-section">
            <div className="pe-card">
              <h3>Search listing</h3>
              <div className="pe-seo-preview">
                <small>{slugifyValue(current.slug || current.name) || 'product'}</small>
                <b>{current.seoTitle || current.name || 'Meta title'}</b>
                <p>{current.seoDescription || 'Meta description appears here.'}</p>
              </div>
              {field('seoTitle', 'Meta title', { count: 60 }, storeId)}
              {field('seoDescription', 'Meta description', { rows: 3, count: 160 }, storeId)}
              {field('seoKeywords', 'Meta keywords', { placeholder: 'keyword one, keyword two' }, storeId)}
              {pair('seoH1', 'H1 heading', { rows: 2 }, storeId)}
            </div>
            <div className="pe-card">
              <h3>Tags & selling details</h3>
              <div className="pe-grid">
                {field('tags', 'Tags', { placeholder: 'tag one, tag two' }, storeId)}
                {field('badges', 'Product badges', { placeholder: 'New, Sale' }, storeId)}
                {field('soldBy', 'Sold by', {}, storeId)}
                {field('deliveredBy', 'Delivered by', {}, storeId)}
                {field('paymentInfo', 'Payment info', { wide: true }, storeId)}
              </div>
            </div>
          </div>
        ) : null}

        {section === 'shipping' ? (
          <div className="edit-section">
            <div className="pe-card">
              <h3>Package</h3>
              <div className="pe-grid four">
                {field('shippingWeightKg', 'Weight (kg)', { props: numberProps }, storeId)}
                {field('lengthCm', 'Length (cm)', { props: numberProps }, storeId)}
                {field('widthCm', 'Width (cm)', { props: numberProps }, storeId)}
                {field('heightCm', 'Height (cm)', { props: numberProps }, storeId)}
              </div>
              <div className="pe-grid three">
                {field('hsCode', 'HS code', {}, storeId)}
                {field('originCountry', 'Origin country', {}, storeId)}
                {field('customShippingCharge', 'Custom shipping charge', { props: numberProps }, storeId)}
              </div>
            </div>
            <div className="pe-card">
              <h3>Shipping by country</h3>
              <div className="pe-ship">
                <span /><b>Charge</b><b>Days</b>
                {COUNTRIES.map(([code, label]) => (
                  <div key={code} className="pe-ship-row">
                    <span>{label}</span>
                    <input aria-label={`${STORE_NAMES[storeId]} ${label} charge`} type="number" step="any" min="0" value={current.customShippingCharges[code] ?? ''} onChange={(event) => patchForm(storeId, { customShippingCharges: { ...current.customShippingCharges, [code]: event.target.value } })} />
                    <input aria-label={`${STORE_NAMES[storeId]} ${label} days`} value={current.customShippingDays[code] ?? ''} onChange={(event) => patchForm(storeId, { customShippingDays: { ...current.customShippingDays, [code]: event.target.value } })} />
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
              {current.variants.length ? (
                <div className="pe-variants">
                  <div className="pe-variant head"><span>Variant</span><span>SKU</span><span>Sale price</span><span>Regular price</span><span>Stock</span></div>
                  {current.variants.map((variant, index) => (
                    <div className="pe-variant" key={index}>
                      <b>{[selectionOf(variant.options), isPack(variant) ? (variant.options.bundleTitle || `${variant.options.bundleQty} pcs`) : ''].filter(Boolean).join(' · ') || variant.title || `Variant ${index + 1}`}</b>
                      <input aria-label={`${STORE_NAMES[storeId]} variant SKU`} value={variant.sku} placeholder={isPack(variant) ? current.sku : undefined} onChange={(event) => updateVariant(storeId, index, { sku: event.target.value })} />
                      <input aria-label={`${STORE_NAMES[storeId]} variant sale price`} type="number" step="any" min="0" value={variant.price} onChange={(event) => updateVariant(storeId, index, { price: event.target.value })} />
                      <input aria-label={`${STORE_NAMES[storeId]} variant regular price`} type="number" step="any" min="0" value={variant.AED} onChange={(event) => updateVariant(storeId, index, { AED: event.target.value })} />
                      <input aria-label={`${STORE_NAMES[storeId]} variant stock`} type="number" min="0" value={variant.stock} onChange={(event) => updateVariant(storeId, index, { stock: event.target.value })} />
                    </div>
                  ))}
                </div>
              ) : <p className="pe-hint">This product has no variants.</p>}
            </div>
          </div>
        ) : null}

        {section === 'bundle' ? (
          <BundleEditor
            form={current}
            setForm={(updater) => patchForm(storeId, updater)}
            storeId={storeId}
            storeName={STORE_NAMES[storeId]}
            productId={details[storeId]?.id || ''}
            onError={setError}
          />
        ) : null}
      </>
    );
  }


  return (
    <div className="edit-popup pe-popup">
      <form
        className={`panel edit-panel edit-panel-full pe${editable ? '' : ' read-only'}${!create && bothListed && target === 'both' ? ' both-edit' : ''}`}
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
            if (!aiOpen) setArOpen(false);
            scrollRef.current?.scrollTo?.({ top: 0 });
          }}>✦ AI Auto Fill</button> : null}
          {editable ? <button type="button" className={`btn ghost pe-ar-toggle${arOpen ? ' active' : ''}`} aria-expanded={arOpen} onClick={() => {
            setArOpen((open) => !open);
            if (!arOpen) setAiOpen(false);
            scrollRef.current?.scrollTo?.({ top: 0 });
          }}>Translate to Arabic</button> : null}
          <button type="button" className="pe-icon pe-close" aria-label="Close" disabled={saving} onClick={onClose}>×</button>
        </header>

        <div className="pe-body">
          <aside className="pe-side">
            {!create && !loading ? (
              <div className="pe-stores">
                {listed.length > 1 ? (
                  <>
                    <span className="pe-side-label">Save to</span>
                    <div className="pe-segment pe-store-pick" role="group" aria-label="Save to">
                      <button type="button" className={target === 'both' ? 'active' : ''} aria-pressed={target === 'both'} onClick={() => chooseTarget('both')}>Both stores</button>
                      {listed.map((storeId) => (
                        <button key={storeId} type="button" className={target === storeId ? 'active' : ''} aria-pressed={target === storeId} onClick={() => chooseTarget(storeId)}>{STORE_NAMES[storeId]}</button>
                      ))}
                    </div>
                  </>
                ) : null}
                {listed.length < 2 || target !== 'both' ? (
                  <>
                    <span className="pe-side-label">{target === 'both' ? 'Showing details from' : `Showing ${STORE_NAMES[target] || STORE_NAMES[source]}`}</span>
                    {['store1920', 'hamody'].map((storeId) => (details[storeId]?.id ? (
                      <div key={storeId} className={`pe-store${(target === storeId || source === storeId) ? ' active' : ''}`}>
                        <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                        <b>{money(details[storeId].price)}</b>
                        <small>Stock {details[storeId].stockQuantity}{hasArabic(details[storeId]) ? '' : ' · No Arabic'}</small>
                      </div>
                    ) : (
                      <div key={storeId} className="pe-store missing"><span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span><small>Not listed</small></div>
                    )))}
                  </>
                ) : (
                  ['store1920', 'hamody'].filter((storeId) => !details[storeId]?.id).map((storeId) => (
                    <div key={storeId} className="pe-store missing"><span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span><small>Not listed</small></div>
                  ))
                )}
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
            {!loading && editable && arOpen ? (
              <div className="pe-ar">
                <div className="pe-ai-text">
                  <b>Translate full product to Arabic</b>
                  <p>Turns the English name, brand, descriptions, specs, A+ content, and prices into Arabic. English stays as it is. Translation is optional until you click Update.</p>
                </div>
                <div className="pe-ar-mode" role="radiogroup" aria-label="Arabic that is already filled">
                  <span>Arabic that is already filled</span>
                  <label>
                    <input type="radio" name="pe-ar-mode" checked={arOnlyMissing} disabled={arLoading} onChange={() => setArOnlyMissing(true)} />
                    Keep it, and fill only the empty Arabic
                  </label>
                  <label>
                    <input type="radio" name="pe-ar-mode" checked={!arOnlyMissing} disabled={arLoading} onChange={() => setArOnlyMissing(false)} />
                    Replace it with a new translation
                  </label>
                </div>
                <div className="pe-inline">
                  <button className="btn" type="button" disabled={loading || saving || uploading || arLoading || aiLoading} onClick={runFullTranslate}>
                    {arLoading ? 'Translating…' : (editingBoth() ? 'Translate both stores' : 'Translate this product')}
                  </button>
                  <span className="pe-hint">{editingBoth() ? 'Each store is translated from its own English text.' : 'Review the Arabic fields before saving.'}</span>
                </div>
              </div>
            ) : null}
            {arStatus ? <p className={`pe-status${arLoading ? ' busy' : ''}`} role="status">{arStatus}</p> : null}

            {!loading ? (
            editingBoth() ? (
              <div className="pe-edit-both">
                {['store1920', 'hamody'].map((storeId) => (
                  <section key={storeId} className="pe-store-edit">
                    <header>
                      <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                      <small>{money(formFor(storeId).price)} · Stock {formFor(storeId).stockQuantity}</small>
                    </header>
                    <fieldset className="edit-fields" disabled={!editable}>
                      {renderStoreEditor(storeId)}
                    </fieldset>
                  </section>
                ))}
              </div>
            ) : (
            <fieldset className="edit-fields" disabled={!editable}>
              {renderStoreEditor(source)}
            </fieldset>
            )
            ) : null}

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
                addImages(event.target.files, uploadStoreRef.current || source);
                event.target.value = '';
              }}
            />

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
