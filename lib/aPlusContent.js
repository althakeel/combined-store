export function normalizeAPlusImageList(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map((item) => String(item || '').trim()).filter(Boolean)));
}

export function extractImageUrlsFromHtml(html = '') {
  const source = String(html || '');
  const urls = [];
  const pattern = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let match = pattern.exec(source);
  while (match) {
    const src = String(match[1] || '').trim();
    if (src) urls.push(src);
    match = pattern.exec(source);
  }
  return normalizeAPlusImageList(urls);
}

export function resolveAPlusImageList(storedList, html = '') {
  const fromField = normalizeAPlusImageList(storedList);
  if (fromField.length) return fromField;
  return extractImageUrlsFromHtml(html);
}
