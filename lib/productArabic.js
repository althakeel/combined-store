import { getProductDetail, updateProduct } from '@/lib/productWrite';
import {
  collectArabicFields,
  detailPatchFromTranslations,
  priceArabicPatch,
  translateBatches,
} from '@/lib/productArabicFields';
import { translateFieldsToArabic } from '@/lib/translateArabic';

async function translateFieldMap(fields) {
  const translations = {};
  for (const batch of translateBatches(fields)) {
    Object.assign(translations, await translateFieldsToArabic(batch));
  }
  return translations;
}

export async function buildArabicPatch(source, { onlyMissing = true } = {}) {
  const fields = collectArabicFields(source, { onlyMissing });
  const prices = priceArabicPatch(source, { onlyMissing });
  if (!Object.keys(fields).length) {
    return { patch: prices, translated: Object.keys(prices).length };
  }
  const translations = await translateFieldMap(fields);
  const patch = detailPatchFromTranslations(translations, source, { onlyMissing });
  return { patch, translated: Object.keys(patch).length };
}

export async function translateAndSaveProductArabic(storeId, productId, options = {}) {
  const detail = await getProductDetail(storeId, productId);
  if (!detail) throw new Error('Product not found');
  const { patch, translated } = await buildArabicPatch(detail, options);
  if (!translated) return { storeId, productId, skipped: true };
  await updateProduct(storeId, productId, {
    ...patch,
    sourceStoreId: storeId,
    applyStoreSpecific: true,
  });
  return { storeId, productId, skipped: false };
}

export async function applyArabicTranslations(targets = [], options = {}) {
  const seen = new Set();
  const list = [];
  for (const target of Array.isArray(targets) ? targets : []) {
    const storeId = String(target?.storeId || '').trim();
    const productId = String(target?.productId || target?.id || '').trim();
    const key = `${storeId}:${productId}`;
    if (!storeId || !productId || seen.has(key)) continue;
    seen.add(key);
    list.push({ storeId, productId });
  }
  if (!list.length) throw new Error('Choose at least one product');

  let updated = 0;
  let skipped = 0;
  const errors = [];
  for (const target of list) {
    try {
      const result = await translateAndSaveProductArabic(target.storeId, target.productId, options);
      if (result.skipped) skipped += 1;
      else updated += 1;
    } catch (error) {
      errors.push({
        storeId: target.storeId,
        productId: target.productId,
        error: error?.message || 'Could not translate to Arabic',
      });
    }
  }
  if (!updated && !skipped && errors.length) throw new Error(errors[0].error);
  return { updated, skipped, errors };
}
