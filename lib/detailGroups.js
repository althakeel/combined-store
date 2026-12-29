export const DETAIL_GROUPS = [
  { key: 'name', label: 'Product name' },
  { key: 'description', label: 'Description' },
  { key: 'short', label: 'Short description' },
  { key: 'specs', label: 'Specifications' },
  { key: 'images', label: 'Images' },
  { key: 'categories', label: 'Categories' },
  { key: 'brand', label: 'Brand' },
  { key: 'tags', label: 'Tags and badges' },
  { key: 'seo', label: 'SEO' },
  { key: 'aplus', label: 'A+ content' },
  { key: 'shipping', label: 'Weight, size and codes' },
];

export const DETAIL_LABELS = Object.fromEntries(DETAIL_GROUPS.map((group) => [group.key, group.label]));

export function detailLabel(key) {
  return DETAIL_LABELS[key] || key;
}
