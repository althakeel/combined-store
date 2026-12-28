'use client';

import { useEffect, useRef, useState } from 'react';
import APlusEditor from '@/components/APlusEditor';
import { useCanEdit } from '@/components/Access';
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
  ['bundle', 'Bundle'],
];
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
    enableFBT: Boolean(product?.enableFBT),
    fbtProducts: Array.isArray(product?.fbtProducts) ? product.fbtProducts : [],
    fbtPricingMode: product?.fbtPricingMode || 'none',
    fbtBundlePrice: product?.fbtBundlePrice === '' || product?.fbtBundlePrice == null ? '' : String(product.fbtBundlePrice),
    fbtBundleDiscount: product?.fbtBundleDiscount === '' || product?.fbtBundleDiscount == null ? '' : String(product.fbtBundleDiscount),
    fbtSyncMainPrice: Boolean(product?.fbtSyncMainPrice),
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
  const [translating, setTranslating] = useState('');
  const [error, setError] = useState('');
  const [fbtQuery, setFbtQuery] = useState('');
  const [fbtResults, setFbtResults] = useState([]);
  const [fbtSearching, setFbtSearching] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [aiStatus, setAiStatus] = useState('');

  useEffect(() => {
    let ignore = false;
    const available = (listings || []).filter((item) => item?.storeId && item?.productId);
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

  function setField(patch) {
    setForm((current) => ({ ...current, ...patch }));
  }

  useEffect(() => {
    if (section !== 'bundle' || !form.enableFBT) return undefined;
    if (fbtQuery.trim().length < 2) {
      setFbtResults([]);
      setFbtSearching(false);
      return undefined;
    }
    const timer = setTimeout(async () => {
      setFbtSearching(true);
      const exclude = details[source]?.id || '';
      const response = await fetch(`/api/product/search?store=${source}&q=${encodeURIComponent(fbtQuery)}&exclude=${exclude}`);
      const payload = await response.json().catch(() => ({}));
      setFbtSearching(false);
      if (response.ok) setFbtResults(payload.products || []);
    }, 250);
    return () => clearTimeout(timer);
  }, [section, form.enableFBT, fbtQuery, source, details]);

  function bundleVariantIndexes() {
    return form.variants
      .map((variant, index) => ({ variant, index }))
      .filter(({ variant }) => variant?.options?.bundleQty != null && variant.options.bundleQty !== '');
  }

  function bulkOnlyPacks() {
    const indexes = bundleVariantIndexes();
    return indexes.length > 0 && indexes.every(({ variant }) => {
      const options = variant?.options || {};
      return !String(options.color || '').trim() && !String(options.size || '').trim();
    });
  }

  function addBundlePack() {
    const nextQty = (bulkOnlyPacks() ? bundleVariantIndexes().length : form.bulkPricing.length) + 1;
    const label = nextQty === 1 ? 'Buy 1' : `Bundle of ${nextQty}`;
    if (bulkOnlyPacks()) {
      setField({
        variants: [...form.variants, {
          sku: `${String(form.sku || 'SKU').trim()}-B${nextQty}`,
          title: label,
          price: form.price || '',
          AED: form.compareAt || '',
          stock: form.stockQuantity || 0,
          options: { bundleQty: nextQty, bundleTitle: label, tag: '' },
        }],
      });
      return;
    }
    setField({
      bulkPricing: [...form.bulkPricing, { qty: nextQty, price: form.price || '', AED: form.compareAt || '', label, tag: '' }],
    });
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

  async function runAutofill() {
    const imageUrl = (form.imageUrls || []).find((url) => String(url || '').trim())
      || (form.images || []).find((url) => /^https?:\/\//i.test(String(url || '')));
    if (!imageUrl) {
      setError('Upload at least one product image before AI auto-fill.');
      setSection('media');
      return;
    }
    setAiLoading(true);
    setAiStatus('AI is reading the product image…');
    setError('');
    const response = await fetch('/api/product/ai-autofill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageUrl,
        additionalContext: aiNote,
        includeArabic: true,
        categoryNames: categoryOptions.map((item) => item.name).filter(Boolean),
      }),
    });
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
    const matched = matchCategorySlugs(payload.suggestedCategories, categoryOptions);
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
      showArabic: true,
    }));
    setSection('basics');
    setAiStatus(`Auto-filled with ${payload.provider === 'openai' ? 'OpenAI' : 'Gemini AI'}. Review the details, then save. SKU, price, and stock were left unchanged.`);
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
      const images = [...form.images];
      const imageUrls = [...form.imageUrls];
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
        images.push(payload.url);
        imageUrls.push(payload.displayUrl || payload.url);
      }
      setField({ images, imageUrls });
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
  const supplierOptions = create && target === 'both'
    ? [...new Set([...(details.store1920?.supplierOptions || []), ...(details.hamody?.supplierOptions || [])])].sort((a, b) => a.localeCompare(b))
    : (details[optionStore]?.supplierOptions || []);

  async function save(event) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Product name is required.');
      return;
    }
    if (create) {
      if (!form.sku.trim()) {
        setError('SKU is required.');
        return;
      }
      if (!form.categorySlugs.length) {
        setError('Choose at least one category.');
        return;
      }
      if (!(Number(form.price) > 0)) {
        setError('Enter a sale price.');
        setSection('pricing');
        return;
      }
      if (!form.images.length) {
        setError('Add at least one product image.');
        setSection('media');
        return;
      }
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
      });
      const payload = await response.json().catch(() => ({}));
      setSaving(false);
      if (!response.ok) {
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
      <form className={`panel edit-panel edit-panel-full${editable ? '' : ' read-only'}`} role="dialog" aria-modal="true" aria-labelledby="edit-product-title" onClick={(event) => event.stopPropagation()} onSubmit={editable ? save : (event) => event.preventDefault()}>
        <div className="edit-head">
          {image ? <img src={image} alt="" /> : <div className="edit-photo empty" />}
          <div>
            <p className="send-kicker">Product details</p>
            <h2 id="edit-product-title">{create ? 'Add product' : editable ? 'Edit product' : 'View product'}</h2>
            <p className="muted">{create ? 'Choose both stores, Store1920 only, or Hamody only.' : `${form.sku || 'No SKU'} · Store1920 and Hamody fields, including Arabic.`}</p>
          </div>
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>Close</button>
        </div>
        {loading ? <p className="muted">{create ? 'Loading categories…' : 'Loading product details…'}</p> : null}
        {error ? <p className="error">{error}</p> : null}

        <div className="edit-stores">
          {['store1920', 'hamody'].map((storeId) => {
            const selected = create
              ? target === 'both' || target === storeId
              : Boolean(details[storeId]?.id) && (target === 'both' || target === storeId);
            return create ? (
              <button
                key={storeId}
                type="button"
                className={`edit-store ${selected ? 'active' : 'idle'}`}
                aria-pressed={selected}
                onClick={() => chooseTarget(storeId)}
              >
                <span className="edit-store-top">
                  <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                  <em>{selected ? 'Selected' : 'Not selected'}</em>
                </span>
                <small>{selected ? 'This product will be added here' : 'Click to add only here'}</small>
              </button>
            ) : details[storeId]?.id ? (
              <button
                key={storeId}
                type="button"
                className={`edit-store ${selected ? 'active' : 'idle'} ${source === storeId ? 'loaded' : ''}`}
                aria-pressed={selected}
                onClick={() => {
                  loadFrom(storeId);
                  if (target !== 'both') chooseTarget(storeId);
                }}
              >
                <span className="edit-store-top">
                  <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                  <em>{selected ? (source === storeId ? 'Selected · showing' : 'Selected') : 'Not selected'}</em>
                </span>
                <b>{money(details[storeId].price)}</b>
                <small>Stock {details[storeId].stockQuantity} · Cost {money(details[storeId].costPrice)}</small>
                <small>{hasArabic(details[storeId]) ? 'Arabic details saved' : 'No Arabic name yet'}</small>
              </button>
            ) : (
              <div key={storeId} className="edit-store missing">
                <span className="edit-store-top">
                  <span className={`pill ${storeId}`}>{STORE_NAMES[storeId]}</span>
                  <em>Not listed</em>
                </span>
                <small>Not listed</small>
              </div>
            );
          })}
        </div>
        {editable ? <>
        <p className="edit-choice">
          {target === 'both'
            ? (create ? 'Selected: both stores.' : 'Selected: save both stores.')
            : `Selected: ${STORE_NAMES[target]} only.`}
        </p>
        {create && target === 'both' ? <p className="send-note">Both stores get the same SKU, price, stock, Arabic, and details. Categories shown are the ones that exist on both stores.</p> : null}
        {!create && pricesDiffer ? <p className="send-note">The two stores currently have different prices. Saving both stores writes the price below to each one.</p> : null}
        {!create && arabicDiffer ? <p className="send-note">The two stores currently have different Arabic names. Click a store card to load that store, or save both to write the Arabic fields below to each one.</p> : null}

        <div className="tabs filter-chips">
          {(create || (details.store1920?.id && details.hamody?.id)) ? <button type="button" className={target === 'both' ? 'active' : ''} onClick={() => chooseTarget('both')}>Both stores</button> : null}
          {(create || details.store1920?.id) ? <button type="button" className={target === 'store1920' ? 'active' : ''} onClick={() => chooseTarget('store1920')}>Store1920 only</button> : null}
          {(create || details.hamody?.id) ? <button type="button" className={target === 'hamody' ? 'active' : ''} onClick={() => chooseTarget('hamody')}>Hamody only</button> : null}
        </div>

        <div className="ai-autofill">
          <b>AI Auto Fill</b>
          <p>Upload a product image, then fill English and Arabic details from that photo. SKU, price, and stock stay the same. Review before you save.</p>
          <textarea
            rows="2"
            value={aiNote}
            disabled={aiLoading}
            onChange={(event) => setAiNote(event.target.value)}
            placeholder="Optional: material, warranty, package contents..."
          />
          {aiStatus ? <p>{aiStatus}</p> : null}
          <button className="btn" type="button" disabled={loading || saving || uploading || aiLoading} onClick={runAutofill}>
            {aiLoading ? 'Auto filling…' : 'Auto Fill With AI'}
          </button>
        </div>
        </> : null}

        <div className="tabs filter-chips edit-jumps">
          {SECTIONS.map(([id, label]) => (
            <button key={id} type="button" className={section === id ? 'active' : ''} onClick={() => setSection(id)}>{label}</button>
          ))}
        </div>

        <fieldset className="edit-fields" disabled={!editable}>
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
            <div
              className={`image-drop ${dragOver ? 'over' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => { if (!loading && !saving && !uploading) fileInputRef.current?.click(); }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  if (!loading && !saving && !uploading) fileInputRef.current?.click();
                }
              }}
              onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                if (!loading && !saving && !uploading) addImages(event.dataTransfer.files);
              }}
            >
              <strong>{uploading ? 'Uploading images…' : 'Upload product images'}</strong>
              <span>Click to open the file manager and choose multiple images, or drop files here, or paste with Ctrl+V.</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                disabled={loading || saving || uploading}
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => {
                  addImages(event.target.files);
                  event.target.value = '';
                }}
              />
            </div>
            <label className="check"><input type="checkbox" checked={form.cardVideoPreviewEnabled} onChange={(event) => setField({ cardVideoPreviewEnabled: event.target.checked })} /> Delay video on product cards</label>
            <label>Delay after video loads (seconds)<input type="number" value={form.cardVideoPreviewDelaySec} onChange={(event) => setField({ cardVideoPreviewDelaySec: event.target.value })} /></label>
            {create && target === 'both' ? <p className="send-note">Images upload to Store1920, then the same pictures are added to Hamody.</p> : null}
            {!create && target === 'both' ? <p className="send-note">Images and slug stay with the store you loaded. Saving both stores updates names, Arabic, prices, stock, descriptions, and SEO on both.</p> : null}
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
          <APlusEditor storeId={source} form={form} setField={setField} bothStores={!create && target === 'both'} />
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
          </div>
        ) : null}

        {section === 'bundle' ? (
          <div className="edit-section">
            <p className="send-note">Bundle packs and frequently bought together options for this product.</p>
            <strong>Bundle packs</strong>
            <p className="muted">Buy 1, Bundle of 2, and other pack sizes customers can choose on the product page.</p>
            {bulkOnlyPacks() ? bundleVariantIndexes().map(({ variant, index }) => (
              <div key={`${variant.sku}-${index}`} className="edit-variant">
                <label>Pack label<input value={variant.options?.bundleTitle || variant.title || ''} onChange={(event) => {
                  const variants = form.variants.map((item, itemIndex) => itemIndex === index ? {
                    ...item,
                    title: event.target.value,
                    options: { ...(item.options || {}), bundleTitle: event.target.value },
                  } : item);
                  setField({ variants });
                }} /></label>
                <div className="mini-grid">
                  <label>Qty<input type="number" value={variant.options?.bundleQty ?? ''} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? {
                      ...item,
                      options: { ...(item.options || {}), bundleQty: event.target.value },
                    } : item);
                    setField({ variants });
                  }} /></label>
                  <label>Sale price<input type="number" step="0.01" value={variant.price} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, price: event.target.value } : item);
                    setField({ variants });
                  }} /></label>
                  <label>Regular price<input type="number" step="0.01" value={variant.AED} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? { ...item, AED: event.target.value } : item);
                    setField({ variants });
                  }} /></label>
                  <label>Tag<input value={variant.options?.tag || ''} onChange={(event) => {
                    const variants = form.variants.map((item, itemIndex) => itemIndex === index ? {
                      ...item,
                      options: { ...(item.options || {}), tag: event.target.value },
                    } : item);
                    setField({ variants });
                  }} /></label>
                </div>
                <button className="btn ghost tiny" type="button" onClick={() => setField({ variants: form.variants.filter((_, itemIndex) => itemIndex !== index) })}>Remove pack</button>
              </div>
            )) : (
              <>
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
                      <label>Regular price<input type="number" step="0.01" value={pack.AED} onChange={(event) => {
                        const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, AED: event.target.value } : item);
                        setField({ bulkPricing });
                      }} /></label>
                      <label>Tag<input value={pack.tag || ''} onChange={(event) => {
                        const bulkPricing = form.bulkPricing.map((item, itemIndex) => itemIndex === index ? { ...item, tag: event.target.value } : item);
                        setField({ bulkPricing });
                      }} /></label>
                    </div>
                    <button className="btn ghost tiny" type="button" onClick={() => setField({ bulkPricing: form.bulkPricing.filter((_, itemIndex) => itemIndex !== index) })}>Remove pack</button>
                  </div>
                )) : <p className="muted">No bundle packs yet.</p>}
              </>
            )}
            <button className="btn ghost tiny" type="button" onClick={addBundlePack}>Add pack</button>

            <label className="check">
              <input type="checkbox" checked={form.enableFBT} onChange={(event) => setField({ enableFBT: event.target.checked })} />
              Enable frequently bought together
            </label>
            {form.enableFBT ? (
              <>
                <div className="tabs filter-chips">
                  {[
                    ['none', 'No discount'],
                    ['percent', 'Percentage'],
                    ['fixed', 'Fixed price'],
                  ].map(([id, label]) => (
                    <button key={id} type="button" className={form.fbtPricingMode === id ? 'active' : ''} onClick={() => setField({
                      fbtPricingMode: id,
                      fbtBundlePrice: id === 'fixed' ? form.fbtBundlePrice : '',
                      fbtBundleDiscount: id === 'percent' ? form.fbtBundleDiscount : '',
                    })}>{label}</button>
                  ))}
                </div>
                {form.fbtPricingMode === 'percent' ? (
                  <label>Discount %<input type="number" min="0" max="100" step="0.1" value={form.fbtBundleDiscount} onChange={(event) => setField({ fbtBundleDiscount: event.target.value })} /></label>
                ) : null}
                {form.fbtPricingMode === 'fixed' ? (
                  <label>Together price<input type="number" min="0" step="0.01" value={form.fbtBundlePrice} onChange={(event) => setField({ fbtBundlePrice: event.target.value })} /></label>
                ) : null}
                <label className="check">
                  <input type="checkbox" checked={form.fbtSyncMainPrice} onChange={(event) => setField({ fbtSyncMainPrice: event.target.checked })} />
                  Also update the main price
                </label>
                <p className="muted">Selected products {form.fbtProducts.length} / 10. Search uses {STORE_NAMES[source]}. Saving both stores matches the same SKU on the other store.</p>
                {form.fbtProducts.map((item) => (
                  <div key={item.id || item.sku} className="bundle-pick">
                    {item.image ? <img src={item.image} alt="" /> : <div className="product-photo empty" />}
                    <div>
                      <b>{item.name}</b>
                      <small>{item.sku || 'No SKU'} · {money(item.price)}</small>
                    </div>
                    <label className="btn ghost tiny aplus-file">
                      {item.addonIcon ? 'Change icon' : 'Add icon'}
                      <input type="file" accept="image/*" hidden onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (!file) return;
                        const body = new FormData();
                        body.append('storeId', source);
                        body.append('file', file);
                        const response = await fetch('/api/upload', { method: 'POST', body });
                        const payload = await response.json().catch(() => ({}));
                        if (!response.ok || !payload.url) {
                          setError(payload.error || 'Could not upload icon');
                          return;
                        }
                        setField({
                          fbtProducts: form.fbtProducts.map((row) => (row.id === item.id && row.sku === item.sku ? { ...row, addonIcon: payload.displayUrl || payload.url } : row)),
                        });
                      }} />
                    </label>
                    {item.addonIcon ? (
                      <button className="btn ghost tiny" type="button" onClick={() => setField({
                        fbtProducts: form.fbtProducts.map((row) => (row.id === item.id && row.sku === item.sku ? { ...row, addonIcon: '' } : row)),
                      })}>Clear icon</button>
                    ) : null}
                    <button className="btn ghost tiny" type="button" onClick={() => setField({ fbtProducts: form.fbtProducts.filter((row) => !(row.id === item.id && row.sku === item.sku)) })}>Remove</button>
                  </div>
                ))}
                <label>Search bundle products
                  <input value={fbtQuery} onChange={(event) => setFbtQuery(event.target.value)} placeholder="Search name, SKU, or brand" />
                </label>
                <p className="muted">
                  {fbtQuery.trim().length < 2
                    ? 'Type at least 2 characters. You can add up to 10 products.'
                    : fbtSearching
                      ? 'Searching products…'
                      : fbtResults.filter((item) => !form.fbtProducts.some((row) => row.sku && row.sku === item.sku)).length
                        ? `Showing ${fbtResults.filter((item) => !form.fbtProducts.some((row) => row.sku && row.sku === item.sku)).length} matches.`
                        : 'No matching products found.'}
                </p>
                {fbtResults.filter((item) => !form.fbtProducts.some((row) => row.sku && row.sku === item.sku)).map((item) => (
                  <div key={item.id} className="bundle-pick">
                    {item.image ? <img src={item.image} alt="" /> : <div className="product-photo empty" />}
                    <div>
                      <b>{item.name}</b>
                      <small>{item.sku || 'No SKU'} · {money(item.price)}</small>
                    </div>
                    <button className="btn tiny" type="button" disabled={form.fbtProducts.length >= 10} onClick={() => setField({ fbtProducts: [...form.fbtProducts, { ...item, addonIcon: '' }] })}>Add</button>
                  </div>
                ))}
              </>
            ) : null}
          </div>
        ) : null}

        </fieldset>

        <div className="row-actions edit-popup-actions">
          {editable ? <button className="btn" type="submit" disabled={saving || loading || uploading}>
            {saving
              ? (create ? 'Adding…' : 'Saving…')
              : create
                ? (target === 'both' ? 'Add to both stores' : `Add to ${STORE_NAMES[target] || 'store'}`)
                : (target === 'both' ? 'Update both stores' : `Update ${STORE_NAMES[target] || 'store'}`)}
          </button> : null}
          <button className="btn ghost" type="button" disabled={saving} onClick={onClose}>{editable ? 'Cancel' : 'Close'}</button>
        </div>
      </form>
    </div>
  );
}
