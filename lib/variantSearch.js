const HIDDEN_OPTIONS = new Set(['image', 'imageSlot', 'bundleQty', 'optionLabel', 'tag', 'bundleTitle', 'title']);

const text = (value) => (value == null ? '' : String(value).trim());

export const VARIANT_PROJECTION = {
  'variants.sku': 1,
  'variants.title': 1,
  'variants.name': 1,
  'variants.options': 1,
  'variants.price': 1,
  'variants.stock': 1,
  'variants.stockQuantity': 1,
};

export function variantSkus(product) {
  const main = text(product?.sku);
  const list = Array.isArray(product?.variants) ? product.variants : [];
  return [...new Set(list.map((variant) => text(variant?.sku)).filter((sku) => sku && sku !== main))];
}

function variantName(variant) {
  const options = variant?.options && typeof variant.options === 'object' ? variant.options : {};
  const parts = Object.entries(options)
    .filter(([key, value]) => !HIDDEN_OPTIONS.has(key) && (typeof value === 'string' || typeof value === 'number') && text(value))
    .map(([, value]) => text(value));
  const label = parts.join(' / ') || text(options.optionLabel || options.bundleTitle || variant?.title || variant?.name || options.title);
  return label.replace(/&amp;/g, '&').replace(/"/g, '');
}

export function matchedVariants(product, q) {
  const search = text(q).toLowerCase();
  if (!search || !product) return [];
  const main = text(product.sku);
  const list = Array.isArray(product.variants) ? product.variants : [];
  return list
    .filter((variant) => {
      const sku = text(variant?.sku);
      return sku && sku !== main && sku.toLowerCase().includes(search);
    })
    .map((variant) => ({
      sku: text(variant.sku),
      label: variantName(variant),
      price: Number(variant.price || 0) || 0,
      stock: Number(variant.stockQuantity ?? variant.stock ?? 0) || 0,
    }));
}
